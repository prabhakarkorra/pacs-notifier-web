import React, { useRef, useState } from "react";
import { Shield, Bell, Download, Upload, LogOut } from "lucide-react";
import { ALL_STATUS_META, AppSettings, CaseStatus } from "../types";
import { exportSafeConfigJson, importSafeConfigJson } from "../storage/prefs";

interface Props {
  settings: AppSettings;
  userEmail: string;
  onSaveSettings: (next: AppSettings) => void;
  onSignOut: () => void;
}

export const SettingsView: React.FC<Props> = ({ settings, userEmail, onSaveSettings, onSignOut }) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const requestNotifPerm = async () => {
    if (typeof Notification === "undefined") {
      setMsg("Browser notifications not supported in this browser.");
      return;
    }
    const res = await Notification.requestPermission();
    setMsg(`Browser Notification permission: ${res}`);
  };

  const toggleStatus = (st: CaseStatus) => {
    const exists = settings.notifyStatuses.includes(st);
    const next = exists ? settings.notifyStatuses.filter((x) => x !== st) : [...settings.notifyStatuses, st];
    onSaveSettings({ ...settings, notifyStatuses: next });
  };

  const handleExport = () => {
    const json = exportSafeConfigJson(settings);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `radeze_pacs_web_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg("Exported safe backup JSON (credentials excluded).");
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const restored = importSafeConfigJson(txt);
      onSaveSettings(restored);
      setMsg("Settings & Dashboard layout restored from backup!");
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : "Invalid backup file");
    }
  };

  return (
    <div style={{ padding: 16, maxWidth: 820, margin: "0 auto", display: "grid", gap: 12 }}>
      {/* Connection & Security Card */}
      <div className="card" style={{ borderColor: "rgba(16, 185, 129, 0.45)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Shield size={18} color="#10B981" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Encrypted Session & Auto-ReLogin Active</div>
              <div style={{ fontSize: 12, color: "#94a3b8" }}>
                Signed in as <strong style={{ color: "#fff" }}>{userEmail}</strong> via {settings.workerUrl}
              </div>
            </div>
          </div>
          <button
            onClick={onSignOut}
            className="pill-btn"
            style={{ borderColor: "#ff1744", color: "#ff8a80" }}
          >
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </div>

      {/* Sync & Alert Preferences */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, color: "#00e5ff", marginBottom: 10 }}>
          Live Sync & In-App Notification Preferences
        </div>
        <div style={{ display: "grid", gap: 10 }}>
          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
            <span>Foreground UI Polling Interval (seconds)</span>
            <input
              type="number"
              min={5}
              max={300}
              value={settings.pollingSeconds}
              onChange={(e) => onSaveSettings({ ...settings, pollingSeconds: Number(e.target.value) || 10 })}
              className="pill-btn"
              style={{ width: 80, textAlign: "center" }}
            />
          </label>

          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
            <span>In-App Popup Banner (only while app is open)</span>
            <input
              type="checkbox"
              checked={settings.inAppPopupEnabled}
              onChange={(e) => onSaveSettings({ ...settings, inAppPopupEnabled: e.target.checked })}
            />
          </label>

          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
            <span>Audio Chime on New Study / Status Change</span>
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => onSaveSettings({ ...settings, soundEnabled: e.target.checked })}
            />
          </label>

          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
            <span>Compact Worklist Rows</span>
            <input
              type="checkbox"
              checked={settings.compactWorklist}
              onChange={(e) => onSaveSettings({ ...settings, compactWorklist: e.target.checked })}
            />
          </label>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
            <span>Desktop / Mobile Browser Notifications</span>
            <button onClick={requestNotifPerm} className="pill-btn active">
              <Bell size={13} /> Enable Permission
            </button>
          </div>
        </div>
      </div>

      {/* Status Alert Filters */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, color: "#00e5ff", marginBottom: 8 }}>
          Alert Status Triggers
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {ALL_STATUS_META.map((m) => {
            const on = settings.notifyStatuses.includes(m.key);
            return (
              <button
                key={m.key}
                onClick={() => toggleStatus(m.key)}
                className="pill-btn"
                style={{
                  borderColor: on ? m.color : "#25304c",
                  color: on ? "#fff" : "#64748b",
                  background: on ? `${m.color}28` : "#0b0e17",
                }}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Backup & Restore */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, color: "#00e5ff", marginBottom: 8 }}>
          Configuration Backup & Restore
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={handleExport} className="pill-btn active">
            <Download size={14} /> Export Settings JSON
          </button>
          <button onClick={() => fileRef.current?.click()} className="pill-btn">
            <Upload size={14} /> Restore from JSON
          </button>
          <input ref={fileRef} type="file" accept="application/json" onChange={handleImport} style={{ display: "none" }} />
        </div>
        {msg && <div style={{ fontSize: 12, color: "#00e676", marginTop: 8 }}>{msg}</div>}
      </div>
    </div>
  );
};
