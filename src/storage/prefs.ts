import { ALL_STATUS_META, AppSettings, DashboardCardConfig } from "../types";

const SETTINGS_STORAGE_KEY = "pacs_notifier_web_settings_v1";
const SESSION_STORAGE_KEY = "pacs_notifier_web_session_v1";

export const DEFAULT_DASHBOARD_CARDS: DashboardCardConfig[] = [
  { id: "card_exec_overview", title: "Executive Operations Overview", type: "EXECUTIVE_OVERVIEW", isVisible: true, isPaused: false, width: "FULL" },
  { id: "card_status_grid", title: "Live 9-Status Metric Grid", type: "STATUS_GRID", isVisible: true, isPaused: false, width: "FULL" },
  { id: "card_donut_status", title: "9-Status Lifecycle Donut", type: "STATUS_DONUT", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_hourly_inflow", title: "24h Hourly Inflow", type: "HOURLY_INFLOW", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_tat_efficiency", title: "Turnaround Time (TAT)", type: "TAT_EFFICIENCY", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_sla_compliance", title: "SLA Compliance (2h / STAT 1h)", type: "SLA_COMPLIANCE", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_modality_workload", title: "Modality Workload", type: "MODALITY_WORKLOAD", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_urgency_modality", title: "STAT vs Routine by Modality", type: "URGENCY_MODALITY", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_center_workload", title: "Diagnostic Center Volume", type: "CENTER_WORKLOAD", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_doctor_workload", title: "Radiologist Workload", type: "DOCTOR_WORKLOAD", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_referring_doctors", title: "Referring Physicians", type: "REFERRING_DOCTORS", isVisible: true, isPaused: false, width: "FULL" },
  { id: "card_series_slice_volume", title: "Series & Slice Load", type: "SERIES_SLICE_VOLUME", isVisible: true, isPaused: false, width: "HALF" },
  { id: "card_weekday_trend", title: "Daily Volume & Turnaround Trend", type: "WEEKDAY_TREND", isVisible: true, isPaused: false, width: "HALF" },
];

export const DEFAULT_SETTINGS: AppSettings = {
  workerUrl: "https://pacs-notifier-worker.prabhakar-korra.workers.dev",
  pollingSeconds: 10,
  soundEnabled: true,
  browserNotifEnabled: true,
  inAppPopupEnabled: true,
  compactWorklist: false,
  liveDashboardAutoRefresh: true,
  notifyStatuses: ALL_STATUS_META.map((s) => s.key),
  dashboardCards: DEFAULT_DASHBOARD_CARDS,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    const mergedCards = DEFAULT_DASHBOARD_CARDS.map((def) => {
      const found = Array.isArray(parsed.dashboardCards)
        ? parsed.dashboardCards.find((c: DashboardCardConfig) => c?.id === def.id)
        : null;
      return found ? { ...def, ...found } : def;
    });
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      pollingSeconds: Math.max(5, Math.min(300, Number(parsed.pollingSeconds) || 10)),
      dashboardCards: mergedCards,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

export interface StoredSession {
  sessionToken: string;
  email: string;
  userName: string;
  userRole: string;
  companyId: string;
  isAdmin?: boolean;
}

export function loadSession(): StoredSession | null {
  try {
    // Session token sits in sessionStorage by default (cleared when browser exits for strict hygiene)
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY) || localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.sessionToken ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession | null, rememberDevice: boolean): void {
  sessionStorage.removeItem(SESSION_STORAGE_KEY);
  localStorage.removeItem(SESSION_STORAGE_KEY);
  if (!session) return;
  const serialized = JSON.stringify(session);
  sessionStorage.setItem(SESSION_STORAGE_KEY, serialized);
  if (rememberDevice) {
    localStorage.setItem(SESSION_STORAGE_KEY, serialized);
  }
}

export function exportSafeConfigJson(settings: AppSettings): string {
  // Never exports session tokens, passwords, or bot tokens
  return JSON.stringify(
    {
      version: 2,
      exportedAt: new Date().toISOString(),
      app: "pacs-notifier-web",
      settings,
    },
    null,
    2
  );
}

export function importSafeConfigJson(jsonText: string): AppSettings {
  const parsed = JSON.parse(jsonText);
  const s = parsed?.settings || parsed;
  if (!s || typeof s !== "object") throw new Error("Invalid backup JSON format");
  const next: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...s,
    pollingSeconds: Math.max(5, Math.min(300, Number(s.pollingSeconds) || 10)),
    dashboardCards: Array.isArray(s.dashboardCards)
      ? DEFAULT_DASHBOARD_CARDS.map((def) => {
          const found = s.dashboardCards.find((c: DashboardCardConfig) => c?.id === def.id);
          return found ? { ...def, ...found } : def;
        })
      : DEFAULT_DASHBOARD_CARDS,
  };
  saveSettings(next);
  return next;
}
