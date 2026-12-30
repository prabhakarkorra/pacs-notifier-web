/**
 * RadEze PACS Notifier — Zero-Cost ($0/mo) Hardened Cloudflare Worker
 *
 * Security Guarantees:
 * 1. Strict Origin-Locked CORS (ALLOWED_ORIGIN or localhost dev; never '*' on authenticated endpoints)
 * 2. HMAC-SHA256 Signed Browser Sessions (constant-time signature verification via Web Crypto API)
 * 3. Server-Side Auto-ReLogin on 401/403 using Encrypted Worker Secrets (no session expiry logout!)
 * 4. Strict Host Allowlist (zero open SSRF proxy) + 8s upstream fetch timeouts
 * 5. 24/7 1-Minute Cron Trigger dispatching Telegram (clickable hidden links + inline buttons) & WhatsApp alerts
 */

const RADEZE_BASE_DEFAULT = "https://radeze.com";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h rolling browser session token
const KV_TOKEN_KEY = "radeze_jwt_cache_v1";
const KV_SNAPSHOT_KEY = "pacs_last_snapshot_v1";
const KV_SETTINGS_KEY = "pacs_server_prefs_v1";
const KV_VAULT_KEY = "pacs_encrypted_vault_v1";
const FETCH_TIMEOUT_MS = 8500;

function securityHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
  const isLocal = origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const matchedOrigin = origin && (allowed.includes(origin) || isLocal) ? origin : allowed[0] || "null";

  return {
    "Access-Control-Allow-Origin": matchedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Pacs-Session",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  };
}

function jsonResponse(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...securityHeaders(origin, env),
    },
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("Upstream timeout"), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// --- Web Crypto HMAC-SHA256 Session Token (stateless, tamper-proof) ---

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const pad = str.length % 4 ? "=".repeat(4 - (str.length % 4)) : "";
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

async function getHmacKey(secret) {
  const keyBytes = new TextEncoder().encode(secret);
  return crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signSessionToken(payloadObj, secret) {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifySessionToken(token, secret) {
  if (!token || !secret || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const key = await getHmacKey(secret);
    const sigBytes = fromBase64Url(parts[1]);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(parts[0]));
    if (!valid) return null;
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    if (!decoded || typeof decoded.exp !== "number" || Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

async function timingSafeStringEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ha = await crypto.subtle.digest("SHA-256", enc.encode(a));
  const hb = await crypto.subtle.digest("SHA-256", enc.encode(b));
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

// --- RadEze Authentication & Automatic Silent Re-Login ---

function getRadezeBase(env) {
  const raw = (env.RADEZE_SERVER_URL || RADEZE_BASE_DEFAULT).trim().replace(/\/+$/, "");
  if (!raw.startsWith("https://")) throw new Error("RADEZE_SERVER_URL must use HTTPS");
  return raw;
}

async function performRadezeLogin(env, email, password) {
  const base = getRadezeBase(env);
  const res = await fetchWithTimeout(`${base}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.token) {
    const msg = data?.error || data?.message || `RadEze login failed (HTTP ${res.status})`;
    throw new Error(msg);
  }

  let companyId = data?.user?.companyId || data?.companyId || "";
  const userId = data?.user?.id || data?.user?._id || "";
  const userRole = data?.user?.role || "user";
  const userName = data?.user?.name || email.trim();

  const tc = data?.user?.teleradiologyCompany || data?.user?.diagnosticCenter;
  if (!companyId && tc) {
    companyId = typeof tc === "string" ? tc : tc._id || tc.id || "";
  }

  if (!companyId) {
    try {
      const authHeader = data.token.startsWith("Bearer ") ? data.token : `Bearer ${data.token}`;
      const valRes = await fetchWithTimeout(`${base}/api/auth/validate-local`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authHeader },
        body: JSON.stringify({ user: { id: userId, email: email.trim() } }),
      });
      if (valRes.ok) {
        const valJson = await valRes.json();
        const snapTc = valJson?.serverSnapshot?.teleradiologyCompany;
        if (snapTc) companyId = typeof snapTc === "string" ? snapTc : snapTc._id || snapTc.id || "";
      }
    } catch {
      // Optional companyId enrichment
    }
  }

  const cached = {
    token: data.token,
    userId,
    userName,
    userRole,
    companyId: companyId || "6943a77eb57502393694abb0",
    email: email.trim(),
    refreshedAt: Date.now(),
  };

  if (env.PACS_KV) {
    await env.PACS_KV.put(KV_TOKEN_KEY, JSON.stringify(cached), { expirationTtl: 86400 });
  }
  return cached;
}

// --- AES-256-GCM Server Vault & Write-Only Secret Masking ---

async function deriveVaultAesKey(secret) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`vault:${secret}`));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptVaultJson(obj, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveVaultAesKey(secret);
  const plain = new TextEncoder().encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  return JSON.stringify({ v: 1, iv: toBase64Url(iv), ct: toBase64Url(new Uint8Array(ct)) });
}

async function decryptVaultJson(raw, secret) {
  if (!raw || !secret) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.iv || !parsed?.ct) return null;
    const key = await deriveVaultAesKey(secret);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(parsed.iv) },
      key,
      fromBase64Url(parsed.ct)
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  } catch {
    return null;
  }
}

function maskSecret(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.length <= 8) return `••••${s.slice(-2)}`;
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function isPublicHttpsWebhookUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (!host || !host.includes(".")) return false;
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host === "[::1]" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^0\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function loadRawVault(env) {
  if (!env.PACS_KV || !env.WORKER_SESSION_SECRET) return {};
  const raw = await env.PACS_KV.get(KV_VAULT_KEY);
  const decrypted = await decryptVaultJson(raw, env.WORKER_SESSION_SECRET);
  return decrypted && typeof decrypted === "object" ? decrypted : {};
}

async function saveRawVault(env, vaultObj) {
  if (!env.PACS_KV || !env.WORKER_SESSION_SECRET) {
    throw new Error("KV storage or WORKER_SESSION_SECRET not bound");
  }
  const encrypted = await encryptVaultJson(vaultObj, env.WORKER_SESSION_SECRET);
  await env.PACS_KV.put(KV_VAULT_KEY, encrypted);
}

const DEFAULT_NOTIFY_STATUSES = [
  "INCOMING",
  "UNASSIGNED",
  "PENDING",
  "QUERY",
  "PRELIMINARY",
  "COMPLETED",
  "REVIEWED",
  "CRITICAL",
  "REMOVED",
];

const STATUS_LABELS = {
  INCOMING: "Incoming",
  UNASSIGNED: "Unassigned",
  PENDING: "Pending",
  QUERY: "Query",
  PRELIMINARY: "Preliminary",
  COMPLETED: "Completed",
  REVIEWED: "Reviewed",
  CRITICAL: "STAT",
  REMOVED: "Removed",
};

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatRadEzeDate(rawVal, tzOffsetMinutes = -330) {
  const s = String(rawVal || "").trim();
  if (!s) return "";

  // Handle pure DICOM date YYYYMMDD
  if (/^\d{8}$/.test(s)) {
    const y = Number(s.slice(0, 4));
    const m = Number(s.slice(4, 6)) - 1;
    const d = Number(s.slice(6, 8));
    if (m >= 0 && m < 12) return `${String(d).padStart(2, "0")} ${MONTHS_SHORT[m]} ${y}`;
    return s;
  }

  // Handle pure YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    if (m >= 1 && m <= 12) return `${String(d).padStart(2, "0")} ${MONTHS_SHORT[m - 1]} ${y}`;
    return s;
  }

  const ms = typeof rawVal === "number" ? rawVal : Date.parse(s);
  if (!Number.isFinite(ms) || ms <= 0) return s;

  // JS getTimezoneOffset() sign convention: -330 means UTC+05:30 => shift = -offset * 60_000
  const offsetMin = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : -330;
  const localDt = new Date(ms - offsetMin * 60000);
  const dd = String(localDt.getUTCDate()).padStart(2, "0");
  const mon = MONTHS_SHORT[localDt.getUTCMonth()];
  const yyyy = localDt.getUTCFullYear();
  let hh = localDt.getUTCHours();
  const ampm = hh >= 12 ? "PM" : "AM";
  hh = hh % 12 || 12;
  const mm = String(localDt.getUTCMinutes()).padStart(2, "0");
  return `${dd} ${mon} ${yyyy}, ${String(hh).padStart(2, "0")}:${mm} ${ampm}`;
}

function formatDurationShort(mins) {
  const n = Math.round(Number(mins || 0));
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 60) return `${n}m`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

async function resolveEffectiveNotifyConfig(env) {
  const v = await loadRawVault(env);
  const envTgToken = (env.TG_BOT_TOKEN || "").trim().replace(/^bot/i, "");
  const envWaToken = (env.WA_API_TOKEN || "").trim();
  const envWaUrl = (env.WA_API_URL || "").trim();
  const envRadezePass = env.RADEZE_PASSWORD || "";

  const tgBotToken = (v.tgBotToken || envTgToken).trim().replace(/^bot/i, "");
  const waApiToken = (v.waApiToken || envWaToken).trim();
  const waApiUrl = (v.waApiUrl !== undefined ? v.waApiUrl : envWaUrl).trim();
  const radezeEmail = (v.radezeEmail !== undefined ? v.radezeEmail : (env.RADEZE_EMAIL || "")).trim();
  const radezePassword = v.radezePassword || envRadezePass;

  const tgChannelId = (v.tgChannelId !== undefined ? v.tgChannelId : (env.TG_CHANNEL_ID || "")).trim();
  const tgChatId = (v.tgChatId !== undefined ? v.tgChatId : (env.TG_CHAT_ID || "")).trim();
  const tgThreadId = (v.tgThreadId !== undefined ? v.tgThreadId : (env.TG_THREAD_ID || "")).trim();
  const waRecipients = (v.waRecipients !== undefined ? v.waRecipients : (env.WA_RECIPIENTS || "")).trim();

  return {
    cronNotifyEnabled: v.cronNotifyEnabled !== undefined ? Boolean(v.cronNotifyEnabled) : true,
    radezeEmail,
    radezePassword,
    radezeCredSource: v.radezePassword ? "Encrypted Vault" : envRadezePass ? "Cloudflare Secret" : "Not Set",
    tgEnabled: v.tgEnabled !== undefined ? Boolean(v.tgEnabled) : Boolean(tgBotToken && (tgChatId || tgChannelId)),
    tgChannelEnabled: v.tgChannelEnabled !== undefined ? Boolean(v.tgChannelEnabled) : Boolean(tgChannelId),
    tgBotToken,
    tgBotTokenSource: v.tgBotToken ? "Encrypted Vault" : envTgToken ? "Cloudflare Secret" : "Not Set",
    tgChatId,
    tgThreadId,
    tgChannelId,
    waEnabled: v.waEnabled !== undefined ? Boolean(v.waEnabled) : Boolean(waApiUrl && waRecipients),
    waApiUrl,
    waApiToken,
    waApiTokenSource: v.waApiToken ? "Encrypted Vault" : envWaToken ? "Cloudflare Secret" : "Not Set",
    waRecipients,
    notifyStatuses:
      Array.isArray(v.notifyStatuses) && v.notifyStatuses.length > 0 ? v.notifyStatuses : DEFAULT_NOTIFY_STATUSES,
  };
}

function buildPublicServerConfig(cfg, isAdmin, localPrefs = {}) {
  if (!isAdmin) {
    return {
      isAdmin: false,
      cronNotifyEnabled: cfg.cronNotifyEnabled,
      tgEnabled: cfg.tgEnabled,
      waEnabled: cfg.waEnabled,
      notifyStatuses: cfg.notifyStatuses,
      prefs: localPrefs,
    };
  }
  return {
    isAdmin: true,
    cronNotifyEnabled: cfg.cronNotifyEnabled,
    radezeAutoLoginSet: Boolean(cfg.radezeEmail && cfg.radezePassword),
    radezeEmail: cfg.radezeEmail,
    radezePasswordSet: Boolean(cfg.radezePassword),
    radezePasswordMask: maskSecret(cfg.radezePassword),
    radezeCredSource: cfg.radezeCredSource,
    tgEnabled: cfg.tgEnabled,
    tgChannelEnabled: cfg.tgChannelEnabled,
    tgBotTokenSet: Boolean(cfg.tgBotToken),
    tgBotTokenMask: maskSecret(cfg.tgBotToken),
    tgBotTokenSource: cfg.tgBotTokenSource,
    tgChatId: cfg.tgChatId,
    tgThreadId: cfg.tgThreadId,
    tgChannelId: cfg.tgChannelId,
    waEnabled: cfg.waEnabled,
    waApiUrl: cfg.waApiUrl,
    waApiTokenSet: Boolean(cfg.waApiToken),
    waApiTokenMask: maskSecret(cfg.waApiToken),
    waApiTokenSource: cfg.waApiTokenSource,
    waRecipients: cfg.waRecipients,
    notifyStatuses: cfg.notifyStatuses,
    prefs: localPrefs,
  };
}

async function getValidRadezeAuth(env, forceRefresh = false) {
  if (!forceRefresh && env.PACS_KV) {
    const raw = await env.PACS_KV.get(KV_TOKEN_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.token) return parsed;
      } catch {
        // Re-login cleanly below
      }
    }
  }

  const cfg = await resolveEffectiveNotifyConfig(env);
  if (cfg.radezeEmail && cfg.radezePassword) {
    return await performRadezeLogin(env, cfg.radezeEmail, cfg.radezePassword);
  }
  throw new Error("Session expired and automatic RadEze Secrets are not configured");
}

async function callRadezeAuthorized(env, pathAndQuery, options = {}) {
  const base = getRadezeBase(env);
  let auth = await getValidRadezeAuth(env, false);

  const runOnce = async (jwt) => {
    const authHeader = jwt.startsWith("Bearer ") ? jwt : `Bearer ${jwt}`;
    return fetchWithTimeout(`${base}${pathAndQuery}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
        Authorization: authHeader,
      },
    });
  };

  let resp = await runOnce(auth.token);
  if (resp.status === 401 || resp.status === 403) {
    // Auto-heal expired RadEze session invisibly!
    auth = await getValidRadezeAuth(env, true);
    resp = await runOnce(auth.token);
  }
  return { resp, auth };
}

// --- Normalize RadEze Study Telemetry ---

function sanitizeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeStatus(raw) {
  const v = String(raw || "").trim().toUpperCase();
  if (["INCOMING", "UPLOADED"].includes(v)) return "INCOMING";
  if (v === "UNASSIGNED") return "UNASSIGNED";
  if (["PENDING", "ASSIGNED", "IN PROGRESS", "IN_PROGRESS", "READING"].includes(v)) return "PENDING";
  if (["QUERY", "ON_HOLD", "HOLD", "PENDING_QUERY", "QUERIED", "QUERY_PENDING"].includes(v)) return "QUERY";
  if (["PRELIMINARY", "PREFINAL", "DRAFT"].includes(v)) return "PRELIMINARY";
  if (["COMPLETED", "FINAL", "REPORTED", "SIGNED"].includes(v)) return "COMPLETED";
  if (["REVIEWED", "APPROVED", "VERIFIED"].includes(v)) return "REVIEWED";
  if (["REMOVED", "CANCELLED", "REJECTED"].includes(v)) return "REMOVED";
  if (["CRITICAL", "STAT", "URGENT", "EMERGENCY"].includes(v)) return "CRITICAL";
  return "INCOMING";
}

function safeNameFromField(el) {
  if (!el) return "";
  if (typeof el === "string") return el.trim();
  if (typeof el === "object") return String(el.Name || el.name || el.fullName || el._id || "").trim();
  return "";
}

function resolveCasesArray(body) {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.cases)) return body.cases;
  if (body && Array.isArray(body.data)) return body.data;
  if (body && Array.isArray(body.worklist)) return body.worklist;
  return [];
}

async function fetchFullWorklistNormalized(env, startDate, endDate, tzOffset) {
  const authInfo = await getValidRadezeAuth(env, false);
  const companyId = encodeURIComponent(authInfo.companyId);
  const params = `companyId=${companyId}&startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}&limit=500&tzOffset=${encodeURIComponent(tzOffset)}`;

  const { resp: radResp, auth } = await callRadezeAuthorized(env, `/api/radiologists/${companyId}`);
  const radMap = {};
  if (radResp.ok) {
    const radList = await radResp.json().catch(() => []);
    if (Array.isArray(radList)) {
      radList.forEach((r) => {
        const id = r._id || r.id;
        const name = (r.Name || r.name || "").trim();
        if (id && name) radMap[id] = name;
      });
    }
  }

  const { resp: p1 } = await callRadezeAuthorized(env, `/api/worklist?${params}&page=1`);
  if (!p1.ok) throw new Error(`RadEze worklist HTTP ${p1.status}`);
  const firstJson = await p1.json();
  let rawAll = resolveCasesArray(firstJson);
  const totalPages = Math.min(Number(firstJson?.totalPages || 1), 20);

  for (let p = 2; p <= totalPages; p++) {
    const { resp: pn } = await callRadezeAuthorized(env, `/api/worklist?${params}&page=${p}`);
    if (pn.ok) {
      const pj = await pn.json();
      rawAll = rawAll.concat(resolveCasesArray(pj));
    }
  }

  const cases = rawAll.map((c) => {
    const isStat = Boolean(c.urgent || c.isUrgent || /^stat$/i.test(c.priority || "") || /^emergency$/i.test(c.priorityType || ""));
    let hasOpenQuery = false;
    if (Array.isArray(c.reviewPanel)) {
      hasOpenQuery = c.reviewPanel.some((rev) => /^open$/i.test(rev?.status || ""));
    }
    const baseSt = normalizeStatus(c.caseStatus || c.status || c.reportStatus || "Incoming");
    const status = hasOpenQuery && !["COMPLETED", "REVIEWED", "REMOVED"].includes(baseSt) ? "QUERY" : baseSt;

    let rawMod = "";
    if (Array.isArray(c.modality)) {
      rawMod = c.modality.map((m) => safeNameFromField(m)).filter(Boolean).join("/");
    } else if (c.modality && typeof c.modality === "object") {
      rawMod = c.modality.name || c.modality.Name || c.modality.code || safeNameFromField(c.modality);
    } else if (c.modality) {
      rawMod = String(c.modality);
    }
    if (!rawMod.trim()) {
      rawMod =
        safeNameFromField(c.modalityName) ||
        (Array.isArray(c.modalitiesInStudy) ? c.modalitiesInStudy.join("/") : safeNameFromField(c.modalitiesInStudy)) ||
        (Array.isArray(c.modalities) ? c.modalities.map((m) => safeNameFromField(m)).filter(Boolean).join("/") : "") ||
        "DX";
    }
    const mod = rawMod.trim().toUpperCase() || "DX";
    const center = safeNameFromField(c.diagnosticCenter) || "Diagnostic Center";
    const assignedDocs = [];
    const radIdToName = {};
    let resolvedReleasedDoc = "";
    let radReportedIso = "";
    let radDraftIso = "";
    let fallbackVersionS3Key = "";

    if (Array.isArray(c.assignedRadiologists)) {
      c.assignedRadiologists.forEach((item) => {
        if (typeof item === "string") {
          const nm = (radMap[item] || "").trim();
          if (nm && !/scantrix/i.test(nm)) {
            radIdToName[item] = nm;
            if (!assignedDocs.includes(nm)) assignedDocs.push(nm);
          }
          return;
        }
        if (!item || typeof item !== "object") return;

        const rad = item.radiologistId;
        const radId =
          typeof rad === "string"
            ? rad
            : rad && typeof rad === "object"
            ? String(rad._id || rad.id || "").trim()
            : String(item._id || "").trim();

        let nm = "";
        if (rad && typeof rad === "object") {
          nm = String(rad.Name || rad.name || rad.fullName || "").trim();
        } else if (typeof rad === "string") {
          nm = String(radMap[rad] || "").trim();
        }
        if (!nm) {
          nm = String(item.radiologistName || item.name || item.Name || radMap[radId] || "").trim();
        }
        // Fallback: reportVersions[*].updatedBy.name when role == "RAD"
        if (!nm && Array.isArray(item.reportVersions)) {
          for (const ver of item.reportVersions) {
            const ub = ver?.updatedBy;
            if (ub && typeof ub === "object" && /^rad$/i.test(String(ub.role || ""))) {
              const cand = String(ub.name || ub.Name || "").trim();
              if (cand) {
                nm = cand;
                break;
              }
            }
          }
        }

        if (nm && !/scantrix/i.test(nm)) {
          if (radId) radIdToName[radId] = nm;
          if (!assignedDocs.includes(nm)) assignedDocs.push(nm);
          const repAt = item.studyReportedDatetime || "";
          const isRelTrue = Boolean(item.isReleased?.status === true);
          const curSt = String(item.currentStatus || "");
          if (isRelTrue || repAt || (!resolvedReleasedDoc && /^final$/i.test(curSt))) {
            resolvedReleasedDoc = nm;
          }
        }

        if (!radReportedIso && item.studyReportedDatetime) {
          radReportedIso = item.studyReportedDatetime;
        }
        if (!radDraftIso) {
          radDraftIso =
            item.studyDraftedDatetime ||
            item.preliminaryDatetime ||
            item.studyPreliminaryDatetime ||
            item.draftDatetime ||
            "";
          if (!radDraftIso && Array.isArray(item.reportVersions)) {
            const preVer = item.reportVersions.find((v) => /^prefinal$/i.test(String(v?.reportStatus || "")));
            if (preVer?.updatedAt) radDraftIso = preVer.updatedAt;
          }
        }
        if (!fallbackVersionS3Key && Array.isArray(item.reportVersions) && item.reportVersions.length > 0) {
          for (let i = item.reportVersions.length - 1; i >= 0; i--) {
            if (item.reportVersions[i]?.s3Key) {
              fallbackVersionS3Key = item.reportVersions[i].s3Key;
              break;
            }
          }
        }
      });
    }

    const relOfId = c.releasedVersion?.releasedOf;
    if (relOfId) {
      const matchedDoc = radIdToName[relOfId] || radMap[relOfId] || "";
      if (matchedDoc && !/scantrix/i.test(matchedDoc)) {
        resolvedReleasedDoc = matchedDoc.trim();
        if (!assignedDocs.includes(resolvedReleasedDoc)) assignedDocs.push(resolvedReleasedDoc);
      }
    }

    const refDoc =
      safeNameFromField(c.referringPhysicianName) ||
      safeNameFromField(c.referringPhysician) ||
      safeNameFromField(c.prescribedBy) ||
      safeNameFromField(c.referralDoctor) ||
      safeNameFromField(c.refDoctor) ||
      "";
    const releasedDoc =
      resolvedReleasedDoc ||
      safeNameFromField(c.releasedVersion?.releasedBy) ||
      safeNameFromField(c.releasedVersion?.doctorName) ||
      "";
    const reportS3Key = c.releasedVersion?.s3Key || c.releasedVersion?.pdfS3Key || fallbackVersionS3Key || "";
    const slices = Number(typeof c.imageCount === "object" ? 1 : c.imageCount || c.slices || c.instances || 1) || 1;
    const series = Number(typeof c.seriesCount === "object" ? c.seriesCount?.count : c.seriesCount || 1) || 1;

    const cInfoTs = c.cInfoUpdatedTimestamp ? Date.parse(c.cInfoUpdatedTimestamp) : 0;
    const createdTs = c.createdAt ? Date.parse(c.createdAt) : 0;
    const startTs = cInfoTs || createdTs || Date.now();
    const completedIso =
      (c.releasedVersion?.status ? c.releasedVersion?.releasedAt : "") ||
      radReportedIso ||
      (["COMPLETED", "REVIEWED"].includes(status) ? c.updatedAt : "") ||
      "";
    const completedTs = completedIso && ["COMPLETED", "REVIEWED"].includes(status) ? Date.parse(completedIso) : 0;
    const computedTat = completedTs > startTs ? (completedTs - startTs) / 60000 : Number(c.totalTatMinutes) || null;

    const recvIso =
      c.studyUploadedTimestamp ||
      c.lastImageReceivedTime ||
      c.lastImageReceivedDatetime ||
      c.studyAcquiredDatetime ||
      c.createdAt ||
      "";
    const receivedMs = recvIso ? Date.parse(recvIso) || Date.now() : Date.now();

    const scanDateFormatted = formatRadEzeDate(
      c.studyAcquiredDatetime || c.studyDate || c.studyUploadedTimestamp || c.createdAt || "",
      tzOffset
    );
    const preliminaryDateFormatted = radDraftIso
      ? formatRadEzeDate(radDraftIso, tzOffset)
      : status === "PRELIMINARY" && c.updatedAt
      ? formatRadEzeDate(c.updatedAt, tzOffset)
      : "";
    const completedDateFormatted = completedIso ? formatRadEzeDate(completedIso, tzOffset) : "";

    const rawAge = String(c.patientAge || c.age || "").trim();
    const rawSex = String(c.patientSex || c.patientGender || c.gender || c.sex || "").trim();
    const patientAgeSex = [rawAge, rawSex].filter(Boolean).join("/");

    return {
      studyInstanceUID: c.studyInstanceUID || c.studyUID || c._id,
      caseId: c._id,
      patientId: c.patientID || c.patientId || c._id,
      patientName: c.patientName || "Unknown Patient",
      patientAgeSex,
      modality: mod.toUpperCase(),
      studyDescription: c.studyDescription || (Array.isArray(c.studyTags) && c.studyTags.join(", ")) || "DIAGNOSTIC STUDY",
      accessionNumber: c.accessionNumber || "",
      numberOfInstances: slices,
      numberOfSeries: series,
      status,
      institutionName: center,
      doctorName: assignedDocs.join(", ") || releasedDoc || "",
      assignedDoctors: assignedDocs,
      releasedDoctorName: releasedDoc,
      referringDoctor: refDoc,
      reportS3Key,
      isUrgent: isStat,
      totalTatMinutes: computedTat,
      slaLimitMinutes: isStat ? 60 : 120,
      receivedAtTimestamp: receivedMs,
      lastUpdatedAtTimestamp: c.updatedAt ? Date.parse(c.updatedAt) || receivedMs : receivedMs,
      studyDate: c.studyDate || "",
      scanDate: scanDateFormatted,
      preliminaryDate: preliminaryDateFormatted,
      completedDate: completedDateFormatted,
    };
  });

  return { cases, user: auth };
}

async function generateViewerUrl(env, studyUID, caseId, patientName, auth) {
  const cid = caseId || studyUID;
  try {
    const { resp } = await callRadezeAuthorized(env, "/api/worklist/viewer-token", {
      method: "POST",
      body: JSON.stringify({
        studyUID,
        caseId: cid,
        viewerRole: auth.userRole || "user",
        viewerId: auth.userId || "",
        patientName,
      }),
    });
    const j = await resp.json().catch(() => ({}));
    if (j?.token) return `https://viewer.radeze.com/viewer?caseId=${encodeURIComponent(cid)}&token=${encodeURIComponent(j.token)}`;
  } catch {}
  return `https://viewer.radeze.com/viewer?caseId=${encodeURIComponent(cid)}`;
}

async function generateReportPdfUrl(env, s3Key, filename, tzOffset, auth) {
  if (!s3Key) return null;
  const safeName = `${filename.replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;
  try {
    const q = new URLSearchParams({
      userId: auth.userId || "",
      userRole: auth.userRole || "user",
      s3Key,
      filename: safeName,
      tzOffset: String(tzOffset),
    });
    const { resp } = await callRadezeAuthorized(env, `/api/worklist/download-pdf-token?${q.toString()}`);
    const j = await resp.json().catch(() => ({}));
    if (j?.token) return `${getRadezeBase(env)}/api/worklist/download-pdf/${encodeURIComponent(safeName)}?token=${encodeURIComponent(j.token)}`;
  } catch {}
  return null;
}

// --- Background Telegram & WhatsApp Dispatcher (Runs 24/7 Even With All Browsers Closed) ---

async function dispatchTelegramAlert(env, eventType, pacsCase, oldStatus, auth, cfgOverride = null, forceSend = false) {
  const cfg = cfgOverride || (await resolveEffectiveNotifyConfig(env));
  if (!forceSend && !cfg.tgEnabled) {
    return { ok: false, error: "Telegram alerts disabled" };
  }
  const rawToken = (cfg.tgBotToken || "").trim().replace(/^bot/i, "");
  if (!rawToken) return { ok: false, error: "Telegram Bot Token not set" };

  const targetEntries = [];
  if (cfg.tgChatId) {
    targetEntries.push({ chatId: cfg.tgChatId, threadId: cfg.tgThreadId });
  }
  if ((forceSend || cfg.tgChannelEnabled) && cfg.tgChannelId && cfg.tgChannelId !== cfg.tgChatId) {
    targetEntries.push({ chatId: cfg.tgChannelId, threadId: "" });
  }
  if (targetEntries.length === 0) return { ok: false, error: "No Telegram Chat ID or Channel ID configured" };

  const tzOffset = env.TIMEZONE_OFFSET_MINUTES || "-330";
  const viewerUrl = pacsCase.isTest
    ? "https://prabhakarkorra.github.io/pacs-notifier-web/"
    : await generateViewerUrl(env, pacsCase.studyInstanceUID, pacsCase.caseId, pacsCase.patientName, auth);
  const isDone = ["COMPLETED", "REVIEWED"].includes(pacsCase.status);
  const htmlReportUrl =
    !pacsCase.isTest && isDone && pacsCase.reportS3Key
      ? `https://debp8y81bsymj.cloudfront.net/${pacsCase.reportS3Key}`
      : null;
  const pdfUrl =
    !pacsCase.isTest && isDone && pacsCase.reportS3Key
      ? await generateReportPdfUrl(env, pacsCase.reportS3Key, `${pacsCase.patientName}_${pacsCase.patientId}`, tzOffset, auth)
      : null;

  const newStatusLabel = STATUS_LABELS[pacsCase.status] || pacsCase.status;
  const oldStatusLabel = oldStatus ? STATUS_LABELS[oldStatus] || oldStatus : "";
  const heading = pacsCase.isTest
    ? "✅ <b>RAD-EZE PACS TEST ALERT (TELEGRAM LIVE)</b>"
    : pacsCase.isUrgent || pacsCase.status === "CRITICAL"
    ? eventType === "NEW"
      ? `🚨 <b>[STAT / URGENT] NEW CASE</b>`
      : `🚨 <b>[STAT / URGENT] STATUS UPDATE</b>`
    : eventType === "NEW"
    ? `📥 <b>NEW PACS STUDY</b>`
    : isDone
    ? `✅ <b>CASE COMPLETED</b>`
    : `🔄 <b>STATUS UPDATE</b>`;

  const resolvedDoctor = (pacsCase.doctorName || pacsCase.releasedDoctorName || "").trim();
  const resolvedScanDate =
    pacsCase.scanDate ||
    formatRadEzeDate(pacsCase.studyDate || pacsCase.receivedAtTimestamp || Date.now(), tzOffset);
  const tatText = formatDurationShort(pacsCase.totalTatMinutes);
  const ageSexSuffix = pacsCase.patientAgeSex ? ` (${sanitizeHtml(pacsCase.patientAgeSex)})` : "";
  const accSuffix = pacsCase.accessionNumber ? ` • Acc: <code>${sanitizeHtml(pacsCase.accessionNumber)}</code>` : "";

  const modalityText = sanitizeHtml((pacsCase.modality || "DX").trim() || "DX");
  const lines = [
    pacsCase.institutionName ? `🏥 <b>${sanitizeHtml(pacsCase.institutionName)}</b>` : "",
    `${heading} • <b>${modalityText}</b>`,
    "",
    `👤 <b>Patient:</b> ${sanitizeHtml(pacsCase.patientName)}${ageSexSuffix}`,
    `🆔 <b>ID:</b> <code>${sanitizeHtml(pacsCase.patientId)}</code>${accSuffix}`,
    `🔬 <b>Modality:</b> <b>${modalityText}</b> (${pacsCase.numberOfSeries || 1} Ser / ${pacsCase.numberOfInstances || 1} Img)`,
    `📋 <b>Study:</b> ${sanitizeHtml(pacsCase.studyDescription)}`,
    resolvedDoctor ? `👨‍⚕️ <b>Doctor:</b> ${sanitizeHtml(resolvedDoctor)}` : "",
    pacsCase.referringDoctor ? `🩺 <b>Ref. Doctor:</b> ${sanitizeHtml(pacsCase.referringDoctor)}` : "",
    eventType === "STATUS" && oldStatusLabel
      ? `⚡ <b>Status:</b> ${sanitizeHtml(oldStatusLabel)} ➔ <b>${sanitizeHtml(newStatusLabel)}</b>`
      : `⚡ <b>Status:</b> <b>${sanitizeHtml(newStatusLabel)}</b>`,
    resolvedScanDate ? `📅 <b>Scan Date:</b> ${sanitizeHtml(resolvedScanDate)}` : "",
    pacsCase.status === "PRELIMINARY" && pacsCase.preliminaryDate
      ? `📝 <b>Drafted:</b> ${sanitizeHtml(pacsCase.preliminaryDate)}`
      : "",
    isDone && pacsCase.completedDate
      ? `🏁 <b>Completed:</b> ${sanitizeHtml(pacsCase.completedDate)}${tatText ? ` (TAT: ${tatText})` : ""}`
      : "",
    "",
    `🔗 <a href="${viewerUrl}">${pacsCase.isTest ? "Open RadEze PACS Web App" : "Click to View Study (DICOM Viewer)"}</a>`,
    htmlReportUrl ? `📄 <a href="${htmlReportUrl}">Click to View Clinical Report</a>` : "",
    pdfUrl ? `⬇️ <a href="${pdfUrl}">Click to Download Report PDF</a>` : "",
  ].filter((x) => x !== null && x !== undefined && x !== false);

  const buttons = [[{ text: pacsCase.isTest ? "🌐 Open Web App" : "🔬 Viewer", url: viewerUrl }]];
  if (htmlReportUrl) buttons[0].push({ text: "📄 Report", url: htmlReportUrl });
  if (pdfUrl) buttons[0].push({ text: "⬇️ PDF", url: pdfUrl });

  let okCount = 0;
  let lastError = "";
  for (const target of targetEntries) {
    const payload = {
      chat_id: target.chatId,
      text: lines.join("\n"),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: buttons },
    };
    if (target.threadId && /^\d+$/.test(target.threadId)) {
      payload.message_thread_id = Number(target.threadId);
    }
    const res = await fetchWithTimeout(`https://api.telegram.org/bot${rawToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch((err) => ({ ok: false, status: 0, text: async () => err?.message || "Network error" }));
    if (res && res.ok) {
      okCount++;
    } else {
      const errBody = res ? await res.text().catch(() => "") : "Fetch failed";
      lastError = `HTTP ${res?.status || 0}: ${errBody.slice(0, 140)}`;
    }
  }
  return okCount > 0
    ? { ok: true, detail: `Sent to ${okCount}/${targetEntries.length} Telegram target(s)` }
    : { ok: false, error: lastError || "Telegram delivery failed" };
}

async function dispatchWhatsAppAlert(env, eventType, pacsCase, oldStatus, cfgOverride = null, forceSend = false) {
  const cfg = cfgOverride || (await resolveEffectiveNotifyConfig(env));
  if (!forceSend && !cfg.waEnabled) {
    return { ok: false, error: "WhatsApp alerts disabled" };
  }
  const apiUrl = (cfg.waApiUrl || "").trim();
  const recipients = (cfg.waRecipients || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!apiUrl || !isPublicHttpsWebhookUrl(apiUrl)) {
    return { ok: false, error: "WhatsApp API URL must be a valid public https:// endpoint" };
  }
  if (recipients.length === 0) {
    return { ok: false, error: "No WhatsApp recipients configured" };
  }

  const tzOffset = env.TIMEZONE_OFFSET_MINUTES || "-330";
  const newStatusLabel = STATUS_LABELS[pacsCase.status] || pacsCase.status;
  const oldStatusLabel = oldStatus ? STATUS_LABELS[oldStatus] || oldStatus : "";
  const resolvedDoctor = (pacsCase.doctorName || pacsCase.releasedDoctorName || "").trim();
  const resolvedScanDate =
    pacsCase.scanDate ||
    formatRadEzeDate(pacsCase.studyDate || pacsCase.receivedAtTimestamp || Date.now(), tzOffset);
  const isDone = ["COMPLETED", "REVIEWED"].includes(pacsCase.status);
  const tatText = formatDurationShort(pacsCase.totalTatMinutes);

  const modalityText = (pacsCase.modality || "DX").trim() || "DX";
  const text = [
    pacsCase.institutionName ? `🏥 *${pacsCase.institutionName}*` : "",
    `${pacsCase.isUrgent || pacsCase.status === "CRITICAL" ? "🚨 *[STAT] " : "*"}${
      pacsCase.isTest ? "✅ RAD-EZE PACS TEST ALERT" : eventType === "NEW" ? "📥 NEW STUDY" : isDone ? "✅ CASE COMPLETED" : "🔄 STATUS UPDATE"
    }* - *${modalityText}*`,
    "",
    `👤 *Patient:* ${pacsCase.patientName} (\`${pacsCase.patientId}\`)`,
    `🔬 *Modality:* *${modalityText}* (${pacsCase.numberOfSeries || 1} Ser / ${pacsCase.numberOfInstances || 1} Img)`,
    `📋 *Study:* ${pacsCase.studyDescription}`,
    resolvedDoctor ? `👨‍⚕️ *Doctor:* ${resolvedDoctor}` : "",
    pacsCase.referringDoctor ? `🩺 *Ref. Doctor:* ${pacsCase.referringDoctor}` : "",
    eventType === "STATUS" && oldStatusLabel
      ? `⚡ *Status:* ${oldStatusLabel} ➔ *${newStatusLabel}*`
      : `⚡ *Status:* *${newStatusLabel}*`,
    resolvedScanDate ? `📅 *Scan Date:* ${resolvedScanDate}` : "",
    isDone && pacsCase.completedDate
      ? `🏁 *Completed:* ${pacsCase.completedDate}${tatText ? ` (TAT: ${tatText})` : ""}`
      : "",
  ]
    .filter((x) => x !== null && x !== undefined && x !== false)
    .join("\n");

  const headers = { "Content-Type": "application/json" };
  if (cfg.waApiToken) {
    headers.Authorization = cfg.waApiToken.startsWith("Bearer ") ? cfg.waApiToken : `Bearer ${cfg.waApiToken}`;
  }

  let okCount = 0;
  let lastError = "";
  for (const to of recipients) {
    const r = await fetchWithTimeout(apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ to, type: "text", text: { body: text } }),
    }).catch((err) => ({ ok: false, status: 0, text: async () => err?.message || "Network error" }));
    if (r && r.ok) {
      okCount++;
    } else {
      const errBody = r ? await r.text().catch(() => "") : "Fetch failed";
      lastError = `HTTP ${r?.status || 0}: ${errBody.slice(0, 140)}`;
    }
  }
  return okCount > 0
    ? { ok: true, detail: `Sent to ${okCount}/${recipients.length} WhatsApp recipient(s)` }
    : { ok: false, error: lastError || "WhatsApp API delivery failed" };
}

function getDateWindowStrings(daysBack = 1, tzOffsetMinutes = -330) {
  const offsetMin = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : -330;
  const nowLocalMs = Date.now() - offsetMin * 60000;
  const end = new Date(nowLocalMs).toISOString().slice(0, 10);
  const start = new Date(nowLocalMs - daysBack * 86400000).toISOString().slice(0, 10);
  return { startDate: start, endDate: end };
}

export default {
  // 24/7 Background Cron Poller (every 1 minute, zero browser required)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        const cfg = await resolveEffectiveNotifyConfig(env);
        if (!cfg.cronNotifyEnabled || !cfg.radezeEmail || !cfg.radezePassword) return;
        const tzOffset = env.TIMEZONE_OFFSET_MINUTES || "-330";
        const { startDate, endDate } = getDateWindowStrings(Number(env.DEFAULT_SYNC_DAYS || 1), tzOffset);
        const { cases, user } = await fetchFullWorklistNormalized(env, startDate, endDate, tzOffset);

        const prevRaw = env.PACS_KV ? await env.PACS_KV.get(KV_SNAPSHOT_KEY) : null;
        const prevMap = prevRaw ? JSON.parse(prevRaw) : null;
        const nextMap = {};

        for (const c of cases) {
          nextMap[c.studyInstanceUID] = c.status;
          if (!prevMap) continue; // Baseline sync without flooding old cases
          const oldStatus = prevMap[c.studyInstanceUID];
          const allowedStatus =
            cfg.notifyStatuses.includes(c.status) || (c.isUrgent && cfg.notifyStatuses.includes("CRITICAL"));
          if (!oldStatus && allowedStatus) {
            await dispatchTelegramAlert(env, "NEW", c, null, user, cfg);
            await dispatchWhatsAppAlert(env, "NEW", c, null, cfg);
          } else if (oldStatus && oldStatus !== c.status && allowedStatus) {
            await dispatchTelegramAlert(env, "STATUS", c, oldStatus, user, cfg);
            await dispatchWhatsAppAlert(env, "STATUS", c, oldStatus, cfg);
          }
        }

        if (env.PACS_KV) {
          await env.PACS_KV.put(KV_SNAPSHOT_KEY, JSON.stringify(nextMap), { expirationTtl: 172800 });
        }
      })().catch((err) => console.error("Cron sync error:", err?.message))
    );
  },

  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: securityHeaders(origin, env) });
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "RadEze PACS Worker", cronActive: true }, 200, origin, env);
    }

    const sessionSecret = env.WORKER_SESSION_SECRET || "";
    if (!sessionSecret || sessionSecret.length < 24) {
      return jsonResponse({ error: "Server security misconfigured: WORKER_SESSION_SECRET missing" }, 500, origin, env);
    }

    // Login endpoint: validates user & issues signed short-lived session token (never exposes secrets)
    if (url.pathname === "/api/login" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || env.RADEZE_EMAIL || "").trim();
        const password = String(body.password || "");
        const passcode = String(body.passcode || "");

        // Option 1: Configured Clinic Passcode login (uses Worker Secrets automatically, non-admin viewer role)
        if (env.WORKER_PASSCODE && passcode) {
          const okPass = await timingSafeStringEqual(passcode, env.WORKER_PASSCODE);
          if (!okPass) return jsonResponse({ error: "Invalid access passcode" }, 401, origin, env);
          const auth = await getValidRadezeAuth(env, false);
          const sessionToken = await signSessionToken(
            { email: auth.email, userId: auth.userId, isAdmin: false, exp: Date.now() + SESSION_TTL_MS },
            sessionSecret
          );
          return jsonResponse(
            { sessionToken, user: { email: auth.email, userName: auth.userName, userRole: auth.userRole, companyId: auth.companyId, isAdmin: false } },
            200,
            origin,
            env
          );
        }

        // Option 2: Standard RadEze email + password authentication (also verifies against RadEze live -> grants Admin role)
        if (!email || !password) {
          return jsonResponse({ error: "Email and password required" }, 400, origin, env);
        }
        const auth = await performRadezeLogin(env, email, password);
        const sessionToken = await signSessionToken(
          { email: auth.email, userId: auth.userId, isAdmin: true, exp: Date.now() + SESSION_TTL_MS },
          sessionSecret
        );
        return jsonResponse(
          { sessionToken, user: { email: auth.email, userName: auth.userName, userRole: auth.userRole, companyId: auth.companyId, isAdmin: true } },
          200,
          origin,
          env
        );
      } catch (e) {
        return jsonResponse({ error: e?.message || "Authentication failed" }, 401, origin, env);
      }
    }

    // All endpoints below REQUIRE verified HMAC session token!
    const sessionHeader = request.headers.get("X-Pacs-Session") || "";
    const sessionPayload = await verifySessionToken(sessionHeader, sessionSecret);
    if (!sessionPayload) {
      return jsonResponse({ error: "Unauthorized or expired web session. Please sign in." }, 401, origin, env);
    }

    try {
      if (url.pathname === "/api/worklist" && request.method === "GET") {
        const startDate = url.searchParams.get("startDate") || new Date().toISOString().slice(0, 10);
        const endDate = url.searchParams.get("endDate") || startDate;
        const tzOffset = url.searchParams.get("tzOffset") || env.TIMEZONE_OFFSET_MINUTES || "-330";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
          return jsonResponse({ error: "Invalid YYYY-MM-DD date parameter" }, 400, origin, env);
        }
        const { cases } = await fetchFullWorklistNormalized(env, startDate, endDate, tzOffset);
        return jsonResponse({ cases, syncedAt: Date.now() }, 200, origin, env);
      }

      if (url.pathname === "/api/links" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const auth = await getValidRadezeAuth(env, false);
        const viewerUrl = await generateViewerUrl(env, String(body.studyInstanceUID || ""), String(body.caseId || ""), String(body.patientName || ""), auth);
        const pdfUrl = body.reportS3Key
          ? await generateReportPdfUrl(env, String(body.reportS3Key), `${body.patientName || "Study"}_${body.patientId || ""}`, env.TIMEZONE_OFFSET_MINUTES || "-330", auth)
          : null;
        return jsonResponse({ viewerUrl, pdfUrl }, 200, origin, env);
      }

      if (url.pathname === "/api/shorten" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const targetUrl = String(body.url || "").trim();
        // Strict allowlist so proxy cannot be abused as an open SSRF / URL shortener relay for arbitrary domains
        if (!/^https:\/\/([a-z0-9-]+\.)?(radeze\.com|cloudfront\.net)\//i.test(targetUrl)) {
          return jsonResponse({ shortUrl: targetUrl }, 200, origin, env);
        }
        const encoded = encodeURIComponent(targetUrl);
        for (const api of [
          `https://is.gd/create.php?format=simple&url=${encoded}`,
          `https://da.gd/s?url=${encoded}`,
        ]) {
          try {
            const r = await fetchWithTimeout(api, { headers: { "User-Agent": "RadEzePACS/2.4" } }, 3500);
            if (r.ok) {
              const s = (await r.text()).trim();
              if (s.startsWith("https://") && s.length < 48) {
                return jsonResponse({ shortUrl: s }, 200, origin, env);
              }
            }
          } catch {}
        }
        return jsonResponse({ shortUrl: targetUrl }, 200, origin, env);
      }

      if (url.pathname === "/api/share" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const cfg = await resolveEffectiveNotifyConfig(env);
        const auth = await getValidRadezeAuth(env, false);
        const pacsCase = body.pacsCase || {};
        const channels = Array.isArray(body.channels) ? body.channels : [];
        const includeViewer = Boolean(body.includeViewer);
        const includeReport = Boolean(body.includeReport);
        const viewerUrl = includeViewer ? await generateViewerUrl(env, pacsCase.studyInstanceUID || "", pacsCase.caseId || "", pacsCase.patientName || "", auth) : null;
        const pdfUrl = includeReport && pacsCase.reportS3Key
          ? await generateReportPdfUrl(env, pacsCase.reportS3Key, `${pacsCase.patientName || "Study"}_${pacsCase.patientId || ""}`, env.TIMEZONE_OFFSET_MINUTES || "-330", auth)
          : null;

        const results = [];
        if (channels.includes("TELEGRAM")) {
          const botToken = (cfg.tgBotToken || "").trim().replace(/^bot/i, "");
          const target = String(body.telegramChatId || cfg.tgChatId || cfg.tgChannelId || "").trim();
          if (botToken && target) {
            const resolvedDoc = (pacsCase.doctorName || pacsCase.releasedDoctorName || "").trim();
            const resolvedScanDate =
              pacsCase.scanDate ||
              formatRadEzeDate(
                pacsCase.studyDate || pacsCase.receivedAtTimestamp || Date.now(),
                env.TIMEZONE_OFFSET_MINUTES || "-330"
              );
            const htmlReportUrl =
              includeReport && pacsCase.reportS3Key
                ? `https://debp8y81bsymj.cloudfront.net/${pacsCase.reportS3Key}`
                : null;
            const msg = [
              pacsCase.institutionName ? `🏥 <b>${sanitizeHtml(pacsCase.institutionName)}</b>` : "<b>SCANTRIX TEAM</b>",
              `👤 <b>Patient:</b> ${sanitizeHtml(pacsCase.patientName)} (<code>${sanitizeHtml(pacsCase.patientId)}</code>)`,
              `🔬 <b>Modality:</b> ${sanitizeHtml(pacsCase.modality)} • ${sanitizeHtml(pacsCase.studyDescription)}`,
              resolvedDoc ? `👨‍⚕️ <b>Doctor:</b> ${sanitizeHtml(resolvedDoc)}` : "",
              pacsCase.referringDoctor ? `🩺 <b>Ref. Doctor:</b> ${sanitizeHtml(pacsCase.referringDoctor)}` : "",
              resolvedScanDate ? `📅 <b>Scan Date:</b> ${sanitizeHtml(resolvedScanDate)}` : "",
              viewerUrl ? `🔗 <a href="${viewerUrl}">Click to View Study (DICOM Viewer)</a>` : "",
              htmlReportUrl ? `📄 <a href="${htmlReportUrl}">Click to View Clinical Report</a>` : "",
              pdfUrl ? `⬇️ <a href="${pdfUrl}">Click to Download Report PDF</a>` : "",
              `⏳ <b>Validity:</b> ${sanitizeHtml(body.validity || "24 Hours")}`,
            ].filter(Boolean).join("\n");
            const row = [];
            if (viewerUrl) row.push({ text: "🔬 Viewer", url: viewerUrl });
            if (htmlReportUrl) row.push({ text: "📄 Report", url: htmlReportUrl });
            if (pdfUrl) row.push({ text: "⬇️ PDF", url: pdfUrl });
            const payload = {
              chat_id: target,
              text: msg,
              parse_mode: "HTML",
              disable_web_page_preview: true,
              reply_markup: row.length ? { inline_keyboard: [row] } : undefined,
            };
            if (!body.telegramChatId && target === cfg.tgChatId && cfg.tgThreadId && /^\d+$/.test(cfg.tgThreadId)) {
              payload.message_thread_id = Number(cfg.tgThreadId);
            }
            const r = await fetchWithTimeout(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            results.push(r.ok ? "Telegram sent" : `Telegram HTTP ${r.status}`);
          } else {
            results.push("Telegram bot token or target chat not configured");
          }
        }
        if (channels.includes("WHATSAPP_API")) {
          const waRes = await dispatchWhatsAppAlert(env, "SHARE", pacsCase, pacsCase.status, cfg, true);
          results.push(waRes.ok ? waRes.detail : `WhatsApp: ${waRes.error}`);
        }
        return jsonResponse({ ok: true, results, viewerUrl, pdfUrl }, 200, origin, env);
      }

      if (url.pathname === "/api/server-prefs" && request.method === "GET") {
        const cfg = await resolveEffectiveNotifyConfig(env);
        const saved = env.PACS_KV ? await env.PACS_KV.get(KV_SETTINGS_KEY) : null;
        const localPrefs = saved ? JSON.parse(saved) : {};
        return jsonResponse(buildPublicServerConfig(cfg, Boolean(sessionPayload.isAdmin), localPrefs), 200, origin, env);
      }

      if (url.pathname === "/api/server-prefs" && request.method === "POST") {
        if (!sessionPayload.isAdmin) {
          return jsonResponse({ error: "Admin RadEze email/password login required to edit notification secrets" }, 403, origin, env);
        }
        const body = await request.json().catch(() => ({}));
        const vault = await loadRawVault(env);

        if (body.waApiUrl !== undefined) {
          const nextUrl = String(body.waApiUrl || "").trim();
          if (nextUrl && !isPublicHttpsWebhookUrl(nextUrl)) {
            return jsonResponse({ error: "WhatsApp API URL must be a valid public https:// webhook URL (private IPs/localhost blocked)" }, 400, origin, env);
          }
          vault.waApiUrl = nextUrl;
        }
        if (typeof body.cronNotifyEnabled === "boolean") vault.cronNotifyEnabled = body.cronNotifyEnabled;
        if (typeof body.tgEnabled === "boolean") vault.tgEnabled = body.tgEnabled;
        if (typeof body.tgChannelEnabled === "boolean") vault.tgChannelEnabled = body.tgChannelEnabled;
        if (typeof body.waEnabled === "boolean") vault.waEnabled = body.waEnabled;
        if (body.tgChatId !== undefined) vault.tgChatId = String(body.tgChatId || "").trim();
        if (body.tgThreadId !== undefined) vault.tgThreadId = String(body.tgThreadId || "").trim();
        if (body.tgChannelId !== undefined) vault.tgChannelId = String(body.tgChannelId || "").trim();
        if (body.waRecipients !== undefined) vault.waRecipients = String(body.waRecipients || "").trim();
        if (body.radezeEmail !== undefined) vault.radezeEmail = String(body.radezeEmail || "").trim();
        if (Array.isArray(body.notifyStatuses)) {
          vault.notifyStatuses = body.notifyStatuses.map((s) => String(s)).filter(Boolean);
        }

        // Write-only secret updates: blank string preserves existing encrypted/env secret
        if (body.clearTgBotToken) {
          delete vault.tgBotToken;
        } else if (typeof body.tgBotToken === "string" && body.tgBotToken.trim() && !body.tgBotToken.includes("••••")) {
          vault.tgBotToken = body.tgBotToken.trim().replace(/^bot/i, "");
        }

        if (body.clearWaApiToken) {
          delete vault.waApiToken;
        } else if (typeof body.waApiToken === "string" && body.waApiToken.trim() && !body.waApiToken.includes("••••")) {
          vault.waApiToken = body.waApiToken.trim();
        }

        if (body.clearRadezePassword) {
          delete vault.radezePassword;
        } else if (typeof body.radezePassword === "string" && body.radezePassword.trim() && !body.radezePassword.includes("••••")) {
          vault.radezePassword = body.radezePassword;
        }

        await saveRawVault(env, vault);

        if (env.PACS_KV && body.prefs !== undefined) {
          await env.PACS_KV.put(KV_SETTINGS_KEY, JSON.stringify(body.prefs || {}));
        }

        const updatedCfg = await resolveEffectiveNotifyConfig(env);
        const saved = env.PACS_KV ? await env.PACS_KV.get(KV_SETTINGS_KEY) : null;
        return jsonResponse(
          { ok: true, ...buildPublicServerConfig(updatedCfg, true, saved ? JSON.parse(saved) : {}) },
          200,
          origin,
          env
        );
      }

      if (url.pathname === "/api/test-notification" && request.method === "POST") {
        if (!sessionPayload.isAdmin) {
          return jsonResponse({ error: "Admin RadEze email/password login required to dispatch test alerts" }, 403, origin, env);
        }
        const body = await request.json().catch(() => ({}));
        const channel = String(body.channel || "TELEGRAM").toUpperCase();
        const cfg = await resolveEffectiveNotifyConfig(env);
        const overrideTarget = String(body.target || "").trim();
        const effectiveCfg = overrideTarget
          ? channel === "TELEGRAM"
            ? { ...cfg, tgChatId: overrideTarget }
            : { ...cfg, waRecipients: overrideTarget }
          : cfg;

        const testCase = {
          isTest: true,
          studyInstanceUID: "TEST-UID-001",
          caseId: "TEST-001",
          patientName: "SCANTRIX TEST STUDY",
          patientId: "TEST-001",
          patientAgeSex: "45Y/M",
          accessionNumber: "ACC-2026-001",
          modality: "CT",
          studyDescription: "Test Alert — RadEze PACS Cloud Notifier",
          institutionName: "RadEze Web Cloud (24/7 Worker)",
          doctorName: "Dr. Sample Radiologist",
          referringDoctor: "Dr. Ref Physician",
          scanDate: formatRadEzeDate(Date.now(), env.TIMEZONE_OFFSET_MINUTES || "-330"),
          status: "UNASSIGNED",
          numberOfSeries: 2,
          numberOfInstances: 120,
          isUrgent: false,
        };

        const result =
          channel === "WHATSAPP"
            ? await dispatchWhatsAppAlert(env, "TEST", testCase, null, effectiveCfg, true)
            : await dispatchTelegramAlert(env, "TEST", testCase, null, null, effectiveCfg, true);

        return jsonResponse(result, result.ok ? 200 : 400, origin, env);
      }

      return jsonResponse({ error: "Not found" }, 404, origin, env);
    } catch (e) {
      return jsonResponse({ error: e?.message || "Worker error" }, 500, origin, env);
    }
  },
};
