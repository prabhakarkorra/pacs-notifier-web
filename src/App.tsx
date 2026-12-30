import React, { useCallback, useEffect, useRef, useState } from "react";
import { ListChecks, BarChart3, Settings } from "lucide-react";
import {
  AppSettings,
  CaseAlertEvent,
  CaseStatus,
  DateFilterKey,
  PacsCase,
} from "./types";
import { loadSession, loadSettings, saveSession, saveSettings, StoredSession } from "./storage/prefs";
import { fetchWorklistViaWorker, playAlertChime, triggerBrowserNotification } from "./api/workerClient";
import { resolveDateRangeStrings } from "./utils/dateFilters";
import { LoginModal } from "./components/LoginModal";
import { WorklistView } from "./components/WorklistView";
import { DashboardView } from "./components/DashboardView";
import { SettingsView } from "./components/SettingsView";
import { ShareModal } from "./components/ShareModal";
import { InAppAlertBanner } from "./components/InAppAlertBanner";

type NavTab = "WORKLIST" | "DASHBOARD" | "SETTINGS";

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [session, setSession] = useState<StoredSession | null>(() => loadSession());
  const [tab, setTab] = useState<NavTab>("WORKLIST");
  const [cases, setCases] = useState<PacsCase[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(0);

  const [dateKey, setDateKey] = useState<DateFilterKey>("TODAY");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");

  const [selectedCase, setSelectedCase] = useState<PacsCase | null>(null);
  const [shareCase, setShareCase] = useState<PacsCase | null>(null);
  const [activeAlert, setActiveAlert] = useState<CaseAlertEvent | null>(null);

  const prevStatusMapRef = useRef<Record<string, CaseStatus> | null>(null);

  const updateSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const syncNow = useCallback(async () => {
    if (!session || !settings.workerUrl) return;
    setLoading(true);
    setSyncError(null);
    try {
      const { startDate, endDate } = resolveDateRangeStrings(dateKey, customStart, customEnd);
      const res = await fetchWorklistViaWorker(settings.workerUrl, session.sessionToken, startDate, endDate);
      if (res.unauthorized) {
        saveSession(null, false);
        setSession(null);
        return;
      }
      setCases(res.cases);
      setLastSyncedAt(res.syncedAt);

      // Keep selected inspector synced with live status updates
      setSelectedCase((prevSel) =>
        prevSel ? res.cases.find((c) => c.studyInstanceUID === prevSel.studyInstanceUID) || prevSel : null
      );

      // Detect live changes when viewing Today
      if (dateKey === "TODAY") {
        const nextMap: Record<string, CaseStatus> = {};
        const prevMap = prevStatusMapRef.current;
        for (const c of res.cases) {
          nextMap[c.studyInstanceUID] = c.status;
          if (!prevMap) continue;
          const oldSt = prevMap[c.studyInstanceUID];
          const shouldNotify =
            settings.notifyStatuses.includes(c.status) ||
            (c.isUrgent && settings.notifyStatuses.includes("CRITICAL"));
          if (!oldSt && shouldNotify) {
            const ev: CaseAlertEvent = {
              id: `${c.studyInstanceUID}_${Date.now()}`,
              type: "NEW",
              pacsCase: c,
              newStatus: c.status,
              timestamp: Date.now(),
            };
            if (settings.inAppPopupEnabled) setActiveAlert(ev);
            if (settings.soundEnabled) playAlertChime(c.isUrgent);
            if (settings.browserNotifEnabled) triggerBrowserNotification(`New ${c.modality}: ${c.patientName}`, c, true);
          } else if (oldSt && oldSt !== c.status && shouldNotify) {
            const ev: CaseAlertEvent = {
              id: `${c.studyInstanceUID}_${Date.now()}`,
              type: "STATUS_CHANGE",
              pacsCase: c,
              oldStatus: oldSt,
              newStatus: c.status,
              timestamp: Date.now(),
            };
            if (settings.inAppPopupEnabled) setActiveAlert(ev);
            if (settings.soundEnabled) playAlertChime(c.isUrgent);
            if (settings.browserNotifEnabled) triggerBrowserNotification(`Status ➔ ${c.status}: ${c.patientName}`, c, false);
          }
        }
        prevStatusMapRef.current = nextMap;
      }
    } catch (e: unknown) {
      setSyncError(e instanceof Error ? e.message : "Sync error");
    } finally {
      setLoading(false);
    }
  }, [session, settings, dateKey, customStart, customEnd]);

  useEffect(() => {
    if (!session) return;
    syncNow();
    const shouldPoll = tab === "DASHBOARD" ? settings.liveDashboardAutoRefresh : true;
    if (!shouldPoll) return;
    const id = window.setInterval(syncNow, Math.max(5, settings.pollingSeconds) * 1000);
    return () => window.clearInterval(id);
  }, [session, tab, settings.pollingSeconds, settings.liveDashboardAutoRefresh, syncNow]);

  useEffect(() => {
    if (!activeAlert) return;
    const t = window.setTimeout(() => setActiveAlert(null), 6500);
    return () => window.clearTimeout(t);
  }, [activeAlert]);

  if (!session) {
    return (
      <LoginModal
        initialWorkerUrl={settings.workerUrl}
        onSuccess={(workerUrl, nextSession, remember) => {
          updateSettings({ ...settings, workerUrl });
          saveSession(nextSession, remember);
          setSession(nextSession);
        }}
      />
    );
  }

  const { label: dateLabel } = resolveDateRangeStrings(dateKey, customStart, customEnd);

  return (
    <div className="app-shell">
      <InAppAlertBanner
        event={activeAlert}
        onDismiss={() => setActiveAlert(null)}
        onOpenCase={(ev) => {
          setTab("WORKLIST");
          setSelectedCase(ev.pacsCase);
          setActiveAlert(null);
        }}
      />

      <header className="topbar">
        <div className="brand">
          <div className="brand-dot" />
          <div>
            <div style={{ fontWeight: 800, fontSize: 15, color: "#00e5ff" }}>RadEze PACS Notifier</div>
            <div style={{ fontSize: 11, color: syncError ? "#ff8a80" : "#94a3b8" }}>
              {syncError
                ? syncError
                : lastSyncedAt
                ? `Synced ${new Date(lastSyncedAt).toLocaleTimeString()} • ${cases.length} studies`
                : "Connecting..."}
            </div>
          </div>
        </div>

        <nav className="nav-tabs">
          <button onClick={() => setTab("WORKLIST")} className={`nav-tab ${tab === "WORKLIST" ? "active" : ""}`}>
            <ListChecks size={15} /> Worklist
          </button>
          <button onClick={() => setTab("DASHBOARD")} className={`nav-tab ${tab === "DASHBOARD" ? "active" : ""}`}>
            <BarChart3 size={15} /> Dashboard
          </button>
          <button onClick={() => setTab("SETTINGS")} className={`nav-tab ${tab === "SETTINGS" ? "active" : ""}`}>
            <Settings size={15} /> Settings
          </button>
        </nav>
      </header>

      <main style={{ flex: 1 }}>
        {tab === "WORKLIST" && (
          <WorklistView
            cases={cases}
            dateKey={dateKey}
            dateLabel={dateLabel}
            customStart={customStart}
            customEnd={customEnd}
            onChangeDate={(k, cs, ce) => {
              prevStatusMapRef.current = null;
              setDateKey(k);
              if (cs !== undefined) setCustomStart(cs);
              if (ce !== undefined) setCustomEnd(ce);
            }}
            onRefresh={syncNow}
            loading={loading}
            compact={settings.compactWorklist}
            workerUrl={settings.workerUrl}
            sessionToken={session.sessionToken}
            selectedCase={selectedCase}
            onSelectCase={setSelectedCase}
            onOpenShare={(c) => setShareCase(c)}
          />
        )}

        {tab === "DASHBOARD" && (
          <DashboardView
            cases={cases}
            dateKey={dateKey}
            customStart={customStart}
            customEnd={customEnd}
            onChangeDate={(k, cs, ce) => {
              setDateKey(k);
              if (cs !== undefined) setCustomStart(cs);
              if (ce !== undefined) setCustomEnd(ce);
            }}
            cards={settings.dashboardCards}
            onUpdateCards={(nextCards) => updateSettings({ ...settings, dashboardCards: nextCards })}
            liveAutoRefresh={settings.liveDashboardAutoRefresh}
            onToggleLiveRefresh={() =>
              updateSettings({ ...settings, liveDashboardAutoRefresh: !settings.liveDashboardAutoRefresh })
            }
          />
        )}

        {tab === "SETTINGS" && (
          <SettingsView
            settings={settings}
            userEmail={session.email}
            onSaveSettings={updateSettings}
            onSignOut={() => {
              saveSession(null, false);
              setSession(null);
            }}
          />
        )}
      </main>

      {shareCase && (
        <ShareModal
          pacsCase={shareCase}
          workerUrl={settings.workerUrl}
          sessionToken={session.sessionToken}
          onClose={() => setShareCase(null)}
        />
      )}
    </div>
  );
};
