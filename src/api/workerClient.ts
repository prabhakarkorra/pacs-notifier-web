import { CaseStatus, PacsCase, STATUS_LABEL_MAP } from "../types";

export function normalizeWorkerBase(rawUrl: string): string {
  const clean = rawUrl.trim().replace(/\/+$/, "");
  if (!clean) throw new Error("Cloudflare Worker URL is required");
  if (!/^https:\/\//i.test(clean) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)) {
    throw new Error("Worker URL must start with https://");
  }
  return clean;
}

export async function checkWorkerHealth(workerUrl: string): Promise<{ ok: boolean; cronActive?: boolean }> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/health`);
  if (!res.ok) throw new Error(`Health check failed (HTTP ${res.status})`);
  return res.json();
}

export async function loginViaWorker(
  workerUrl: string,
  payload: { email?: string; password?: string; passcode?: string }
): Promise<{
  sessionToken: string;
  user: { email: string; userName: string; userRole: string; companyId: string; isAdmin?: boolean };
}> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.sessionToken) {
    throw new Error(data?.error || `Login failed (HTTP ${res.status})`);
  }
  return data;
}

export async function fetchWorklistViaWorker(
  workerUrl: string,
  sessionToken: string,
  startDate: string,
  endDate: string
): Promise<{ cases: PacsCase[]; syncedAt: number; unauthorized?: boolean }> {
  const base = normalizeWorkerBase(workerUrl);
  const tzOffset = new Date().getTimezoneOffset();
  const q = new URLSearchParams({
    startDate,
    endDate,
    tzOffset: String(tzOffset),
  });
  const res = await fetch(`${base}/api/worklist?${q.toString()}`, {
    headers: {
      "X-Pacs-Session": sessionToken,
    },
  });
  if (res.status === 401) {
    return { cases: [], syncedAt: Date.now(), unauthorized: true };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Worklist fetch HTTP ${res.status}`);
  }
  return { cases: Array.isArray(data.cases) ? data.cases : [], syncedAt: data.syncedAt || Date.now() };
}

export async function fetchStudyLinks(
  workerUrl: string,
  sessionToken: string,
  pacsCase: PacsCase
): Promise<{ viewerUrl: string; pdfUrl: string | null }> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/links`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Pacs-Session": sessionToken,
    },
    body: JSON.stringify({
      studyInstanceUID: pacsCase.studyInstanceUID,
      caseId: pacsCase.caseId,
      patientName: pacsCase.patientName,
      patientId: pacsCase.patientId,
      reportS3Key: pacsCase.reportS3Key,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Failed to generate tokenized links");
  return {
    viewerUrl: isSafeHttpsUrl(data.viewerUrl) ? data.viewerUrl : `https://viewer.radeze.com/viewer?caseId=${encodeURIComponent(pacsCase.caseId || pacsCase.studyInstanceUID)}`,
    pdfUrl: data.pdfUrl && isSafeHttpsUrl(data.pdfUrl) ? data.pdfUrl : null,
  };
}

export async function shortenUrlViaWorker(
  workerUrl: string,
  sessionToken: string,
  targetUrl: string
): Promise<string> {
  try {
    const base = normalizeWorkerBase(workerUrl);
    const res = await fetch(`${base}/api/shorten`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Pacs-Session": sessionToken,
      },
      body: JSON.stringify({ url: targetUrl }),
    });
    const data = await res.json().catch(() => ({}));
    return data?.shortUrl && isSafeHttpsUrl(data.shortUrl) ? data.shortUrl : targetUrl;
  } catch {
    return targetUrl;
  }
}

export async function shareToTelegramViaWorker(
  workerUrl: string,
  sessionToken: string,
  params: {
    pacsCase: PacsCase;
    includeViewer: boolean;
    includeReport: boolean;
    telegramChatId?: string;
    validity: string;
  }
): Promise<{ results: string[]; viewerUrl: string | null; pdfUrl: string | null }> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/share`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Pacs-Session": sessionToken,
    },
    body: JSON.stringify({
      channels: ["TELEGRAM"],
      ...params,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Share failed (HTTP ${res.status})`);
  return data;
}

export interface ServerNotifyConfigPublic {
  isAdmin: boolean;
  cronNotifyEnabled: boolean;
  radezeAutoLoginSet?: boolean;
  radezeEmail?: string;
  radezePasswordSet?: boolean;
  radezePasswordMask?: string;
  radezeCredSource?: string;
  tgEnabled: boolean;
  tgChannelEnabled?: boolean;
  tgBotTokenSet?: boolean;
  tgBotTokenMask?: string;
  tgBotTokenSource?: string;
  tgChatId?: string;
  tgThreadId?: string;
  tgChannelId?: string;
  waEnabled: boolean;
  waApiUrl?: string;
  waApiTokenSet?: boolean;
  waApiTokenMask?: string;
  waApiTokenSource?: string;
  waRecipients?: string;
  notifyStatuses: CaseStatus[];
}

export interface SaveServerNotifyPayload {
  cronNotifyEnabled?: boolean;
  tgEnabled?: boolean;
  tgChannelEnabled?: boolean;
  tgBotToken?: string;
  clearTgBotToken?: boolean;
  tgChatId?: string;
  tgThreadId?: string;
  tgChannelId?: string;
  waEnabled?: boolean;
  waApiUrl?: string;
  waApiToken?: string;
  clearWaApiToken?: boolean;
  waRecipients?: string;
  radezeEmail?: string;
  radezePassword?: string;
  clearRadezePassword?: boolean;
  notifyStatuses?: CaseStatus[];
}

export async function fetchServerNotifyConfig(
  workerUrl: string,
  sessionToken: string
): Promise<ServerNotifyConfigPublic> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/server-prefs`, {
    headers: { "X-Pacs-Session": sessionToken },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Failed to load cloud vault config (HTTP ${res.status})`);
  return data as ServerNotifyConfigPublic;
}

export async function saveServerNotifyConfig(
  workerUrl: string,
  sessionToken: string,
  payload: SaveServerNotifyPayload
): Promise<ServerNotifyConfigPublic & { ok: boolean }> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/server-prefs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Pacs-Session": sessionToken,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Failed to save encrypted vault (HTTP ${res.status})`);
  return data;
}

export async function sendTestAlertViaWorker(
  workerUrl: string,
  sessionToken: string,
  channel: "TELEGRAM" | "WHATSAPP",
  target?: string
): Promise<{ ok: boolean; detail?: string; error?: string }> {
  const base = normalizeWorkerBase(workerUrl);
  const res = await fetch(`${base}/api/test-notification`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Pacs-Session": sessionToken,
    },
    body: JSON.stringify({ channel, target }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Test notification failed (HTTP ${res.status})`);
  }
  return data;
}

export function isSafeHttpsUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

export function playAlertChime(isStat: boolean): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const tones = isStat ? [880, 1175, 1397] : [660, 880];
    tones.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isStat ? "triangle" : "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.11;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  } catch {
    // Autoplay policy may block before first user click
  }
}

export function triggerBrowserNotification(title: string, c: PacsCase, isNew: boolean): void {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const body = `${c.modality} • ${STATUS_LABEL_MAP[c.status]} • ${c.studyDescription}\n${c.institutionName}${c.doctorName ? " • " + c.doctorName : ""}`;
    new Notification(title, {
      body,
      icon: "./icon.svg",
      tag: `${c.studyInstanceUID}_${isNew ? "new" : c.status}`,
    });
  } catch {
    // Ignore on restricted environments
  }
}
