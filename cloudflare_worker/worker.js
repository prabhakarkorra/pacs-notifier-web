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

  if (env.RADEZE_EMAIL && env.RADEZE_PASSWORD) {
    return await performRadezeLogin(env, env.RADEZE_EMAIL, env.RADEZE_PASSWORD);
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

    const mod = typeof c.modality === "object" ? c.modality?.name || "DX" : String(c.modality || "DX");
    const center = safeNameFromField(c.diagnosticCenter) || "Diagnostic Center";
    const assignedDocs = [];
    if (Array.isArray(c.assignedRadiologists)) {
      c.assignedRadiologists.forEach((item) => {
        const nm = typeof item === "string" ? radMap[item] || "" : item?.name || item?.Name || radMap[item?._id] || "";
        if (nm && !/scantrix/i.test(nm) && !assignedDocs.includes(nm)) assignedDocs.push(nm);
      });
    }
    const refDoc =
      safeNameFromField(c.referringPhysicianName) ||
      safeNameFromField(c.referringPhysician) ||
      safeNameFromField(c.referralDoctor) ||
      safeNameFromField(c.prescribedBy) ||
      safeNameFromField(c.refDoctor) ||
      "";
    const releasedDoc =
      safeNameFromField(c.releasedVersion?.releasedBy) ||
      safeNameFromField(c.releasedVersion?.doctorName) ||
      "";
    const reportS3Key = c.releasedVersion?.s3Key || c.releasedVersion?.pdfS3Key || "";
    const slices = Number(typeof c.imageCount === "object" ? 1 : c.imageCount || c.slices || c.instances || 1) || 1;
    const series = Number(typeof c.seriesCount === "object" ? c.seriesCount?.count : c.seriesCount || 1) || 1;

    const cInfoTs = c.cInfoUpdatedTimestamp ? Date.parse(c.cInfoUpdatedTimestamp) : 0;
    const createdTs = c.createdAt ? Date.parse(c.createdAt) : 0;
    const startTs = cInfoTs || createdTs || Date.now();
    const completedIso = c.releasedVersion?.releasedAt || c.updatedAt || "";
    const completedTs = completedIso && ["COMPLETED", "REVIEWED"].includes(status) ? Date.parse(completedIso) : 0;
    const computedTat = completedTs > startTs ? (completedTs - startTs) / 60000 : Number(c.totalTatMinutes) || null;

    const recvIso = c.studyUploadedTimestamp || c.lastImageReceivedTime || c.lastImageReceivedDatetime || c.createdAt || "";
    const receivedMs = recvIso ? Date.parse(recvIso) || Date.now() : Date.now();

    return {
      studyInstanceUID: c.studyInstanceUID || c.studyUID || c._id,
      caseId: c._id,
      patientId: c.patientID || c.patientId || c._id,
      patientName: c.patientName || "Unknown Patient",
      modality: mod.toUpperCase(),
      studyDescription: c.studyDescription || (Array.isArray(c.studyTags) && c.studyTags.join(", ")) || "DIAGNOSTIC STUDY",
      accessionNumber: c.accessionNumber || "",
      numberOfInstances: slices,
      numberOfSeries: series,
      status,
      institutionName: center,
      doctorName: assignedDocs[0] || releasedDoc || "",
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
      preliminaryDate: status === "PRELIMINARY" ? c.updatedAt || "" : "",
      completedDate: ["COMPLETED", "REVIEWED"].includes(status) ? c.releasedVersion?.releasedAt || c.updatedAt || "" : "",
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

async function dispatchTelegramAlert(env, eventType, pacsCase, oldStatus, auth) {
  const rawToken = (env.TG_BOT_TOKEN || "").trim().replace(/^bot/i, "");
  if (!rawToken) return false;
  const targets = [env.TG_CHAT_ID, env.TG_CHANNEL_ID].map((x) => (x || "").trim()).filter(Boolean);
  if (targets.length === 0) return false;

  const viewerUrl = await generateViewerUrl(env, pacsCase.studyInstanceUID, pacsCase.caseId, pacsCase.patientName, auth);
  const isDone = ["COMPLETED", "REVIEWED"].includes(pacsCase.status);
  const pdfUrl = isDone && pacsCase.reportS3Key
    ? await generateReportPdfUrl(env, pacsCase.reportS3Key, `${pacsCase.patientName}_${pacsCase.patientId}`, env.TIMEZONE_OFFSET_MINUTES || "-330", auth)
    : null;

  const badge = pacsCase.isUrgent || pacsCase.status === "CRITICAL" ? "🚨 <b>STAT / URGENT</b>\n" : "";
  const heading =
    eventType === "NEW"
      ? `🆕 <b>NEW PACS STUDY (${sanitizeHtml(pacsCase.status)})</b>`
      : `🔄 <b>STATUS UPDATE: ${sanitizeHtml(oldStatus)} ➔ ${sanitizeHtml(pacsCase.status)}</b>`;

  const lines = [
    badge + heading,
    `👤 <b>Patient:</b> ${sanitizeHtml(pacsCase.patientName)} (<code>${sanitizeHtml(pacsCase.patientId)}</code>)`,
    `🔬 <b>Modality:</b> ${sanitizeHtml(pacsCase.modality)} • ${pacsCase.numberOfSeries} Ser / ${pacsCase.numberOfInstances} Img`,
    `📋 <b>Study:</b> ${sanitizeHtml(pacsCase.studyDescription)}`,
    `🏥 <b>Center:</b> ${sanitizeHtml(pacsCase.institutionName)}`,
    pacsCase.doctorName ? `🩺 <b>Doctor:</b> ${sanitizeHtml(pacsCase.doctorName)}` : "",
    "",
    `🔗 <a href="${viewerUrl}">Click to View Study (DICOM Viewer)</a>`,
    pdfUrl ? `📄 <a href="${pdfUrl}">Click to Report / Download PDF</a>` : "",
  ].filter(Boolean);

  const buttons = [[{ text: "🔬 Click to View", url: viewerUrl }]];
  if (pdfUrl) buttons[0].push({ text: "📄 Click to Report", url: pdfUrl });

  let okAny = false;
  for (const chatId of targets) {
    const res = await fetchWithTimeout(`https://api.telegram.org/bot${rawToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: buttons },
      }),
    }).catch(() => null);
    if (res && res.ok) okAny = true;
  }
  return okAny;
}

async function dispatchWhatsAppAlert(env, eventType, pacsCase, oldStatus) {
  const apiUrl = (env.WA_API_URL || "").trim();
  const recipients = (env.WA_RECIPIENTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!apiUrl || !apiUrl.startsWith("https://") || recipients.length === 0) return false;

  const text =
    `${pacsCase.isUrgent ? "🚨 STAT " : ""}${eventType === "NEW" ? "NEW STUDY" : `${oldStatus} -> ${pacsCase.status}`}\n` +
    `Patient: ${pacsCase.patientName} (${pacsCase.patientId})\n` +
    `Modality: ${pacsCase.modality} | ${pacsCase.studyDescription}\n` +
    `Center: ${pacsCase.institutionName}`;

  const headers = { "Content-Type": "application/json" };
  if (env.WA_API_TOKEN) {
    headers.Authorization = env.WA_API_TOKEN.startsWith("Bearer ") ? env.WA_API_TOKEN : `Bearer ${env.WA_API_TOKEN}`;
  }

  let anyOk = false;
  for (const to of recipients) {
    const r = await fetchWithTimeout(apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ to, type: "text", text: { body: text } }),
    }).catch(() => null);
    if (r && r.ok) anyOk = true;
  }
  return anyOk;
}

function getDateWindowStrings(daysBack = 1) {
  const now = new Date();
  const end = now.toISOString().slice(0, 10);
  const startDt = new Date(now.getTime() - daysBack * 86400000);
  return { startDate: startDt.toISOString().slice(0, 10), endDate: end };
}

export default {
  // 24/7 Background Cron Poller (every 1 minute, zero browser required)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        if (!env.RADEZE_EMAIL || !env.RADEZE_PASSWORD) return;
        const { startDate, endDate } = getDateWindowStrings(Number(env.DEFAULT_SYNC_DAYS || 1));
        const { cases, user } = await fetchFullWorklistNormalized(env, startDate, endDate, env.TIMEZONE_OFFSET_MINUTES || "-330");

        const prevRaw = env.PACS_KV ? await env.PACS_KV.get(KV_SNAPSHOT_KEY) : null;
        const prevMap = prevRaw ? JSON.parse(prevRaw) : null;
        const nextMap = {};

        for (const c of cases) {
          nextMap[c.studyInstanceUID] = c.status;
          if (!prevMap) continue; // Baseline sync without flooding old cases
          const oldStatus = prevMap[c.studyInstanceUID];
          if (!oldStatus) {
            await dispatchTelegramAlert(env, "NEW", c, null, user);
            await dispatchWhatsAppAlert(env, "NEW", c, null);
          } else if (oldStatus !== c.status) {
            await dispatchTelegramAlert(env, "STATUS", c, oldStatus, user);
            await dispatchWhatsAppAlert(env, "STATUS", c, oldStatus);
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

        // Option 1: Configured Clinic Passcode login (uses Worker Secrets automatically)
        if (env.WORKER_PASSCODE && passcode) {
          const okPass = await timingSafeStringEqual(passcode, env.WORKER_PASSCODE);
          if (!okPass) return jsonResponse({ error: "Invalid access passcode" }, 401, origin, env);
          const auth = await getValidRadezeAuth(env, false);
          const sessionToken = await signSessionToken({ email: auth.email, userId: auth.userId, exp: Date.now() + SESSION_TTL_MS }, sessionSecret);
          return jsonResponse({ sessionToken, user: { email: auth.email, userName: auth.userName, userRole: auth.userRole, companyId: auth.companyId } }, 200, origin, env);
        }

        // Option 2: Standard RadEze email + password authentication (also verifies against RadEze live)
        if (!email || !password) {
          return jsonResponse({ error: "Email and password required" }, 400, origin, env);
        }
        const auth = await performRadezeLogin(env, email, password);
        const sessionToken = await signSessionToken({ email: auth.email, userId: auth.userId, exp: Date.now() + SESSION_TTL_MS }, sessionSecret);
        return jsonResponse({ sessionToken, user: { email: auth.email, userName: auth.userName, userRole: auth.userRole, companyId: auth.companyId } }, 200, origin, env);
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
          const botToken = (env.TG_BOT_TOKEN || "").trim().replace(/^bot/i, "");
          const target = String(body.telegramChatId || env.TG_CHAT_ID || "").trim();
          if (botToken && target) {
            const msg = [
              "<b>SCANTRIX TEAM</b>",
              `👤 <b>Patient:</b> ${sanitizeHtml(pacsCase.patientName)} (<code>${sanitizeHtml(pacsCase.patientId)}</code>)`,
              `🔬 <b>Modality:</b> ${sanitizeHtml(pacsCase.modality)} • ${sanitizeHtml(pacsCase.studyDescription)}`,
              viewerUrl ? `🔗 <a href="${viewerUrl}">Click to View Study (DICOM Viewer)</a>` : "",
              pdfUrl ? `📄 <a href="${pdfUrl}">Click to Report / Download PDF</a>` : "",
              `⏳ <b>Validity:</b> ${sanitizeHtml(body.validity || "24 Hours")}`,
            ].filter(Boolean).join("\n");
            const row = [];
            if (viewerUrl) row.push({ text: "🔬 Click to View", url: viewerUrl });
            if (pdfUrl) row.push({ text: "📄 Click to Report", url: pdfUrl });
            const r = await fetchWithTimeout(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: target, text: msg, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: row.length ? { inline_keyboard: [row] } : undefined }),
            });
            results.push(r.ok ? "Telegram sent" : `Telegram HTTP ${r.status}`);
          } else {
            results.push("Telegram secret/target not configured in Worker");
          }
        }
        return jsonResponse({ ok: true, results, viewerUrl, pdfUrl }, 200, origin, env);
      }

      if (url.pathname === "/api/server-prefs" && request.method === "GET") {
        const saved = env.PACS_KV ? await env.PACS_KV.get(KV_SETTINGS_KEY) : null;
        return jsonResponse({ prefs: saved ? JSON.parse(saved) : {} }, 200, origin, env);
      }

      if (url.pathname === "/api/server-prefs" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        if (env.PACS_KV) {
          await env.PACS_KV.put(KV_SETTINGS_KEY, JSON.stringify(body.prefs || {}));
        }
        return jsonResponse({ ok: true }, 200, origin, env);
      }

      return jsonResponse({ error: "Not found" }, 404, origin, env);
    } catch (e) {
      return jsonResponse({ error: e?.message || "Worker error" }, 500, origin, env);
    }
  },
};
