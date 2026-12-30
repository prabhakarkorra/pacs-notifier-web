import React, { useEffect, useRef, useState } from "react";
import {
  Shield,
  ShieldAlert,
  Bell,
  Download,
  Upload,
  LogOut,
  Send,
  MessageSquare,
  Save,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { ALL_STATUS_META, AppSettings, CaseStatus } from "../types";
import { exportSafeConfigJson, importSafeConfigJson, StoredSession } from "../storage/prefs";
import {
  fetchServerNotifyConfig,
  saveServerNotifyConfig,
  SaveServerNotifyPayload,
  sendTestAlertViaWorker,
  ServerNotifyConfigPublic,
} from "../api/workerClient";

interface Props {
  settings: AppSettings;
  session: StoredSession;
  onSaveSettings: (next: AppSettings) => void;
  onSignOut: () => void;
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid #25304c",
  background: "#0b0e17",
  color: "#f8fafc",
  fontSize: 13,
  boxSizing: "border-box",
};

const badgeStyle = (active: boolean): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 700,
  padding: "2px 8px",
  borderRadius: 999,
  background: active ? "rgba(16, 185, 129, 0.16)" : "rgba(100, 116, 139, 0.18)",
  color: active ? "#10B981" : "#94a3b8",
  border: `1px solid ${active ? "rgba(16, 185, 129, 0.45)" : "rgba(100, 116, 139, 0.35)"}`,
});

export const SettingsView: React.FC<Props> = ({ settings, session, onSaveSettings, onSignOut }) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Cloud Vault state
  const [cloudCfg, setCloudCfg] = useState<ServerNotifyConfigPublic | null>(null);
  const [cloudLoading, setCloudLoading] = useState(true);
  const [cloudSaving, setCloudSaving] = useState(false);
  const [testingChannel, setTestingChannel] = useState<"TELEGRAM" | "WHATSAPP" | null>(null);
  const [cloudStatusMsg, setCloudStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Form fields (secrets are write-only; blank preserves existing Cloudflare Secret or Vault secret)
  const [cronNotifyEnabled, setCronNotifyEnabled] = useState(true);
  const [radezeEmail, setRadezeEmail] = useState("");
  const [radezePasswordInput, setRadezePasswordInput] = useState("");
  const [cloudStatuses, setCloudStatuses] = useState<CaseStatus[]>(ALL_STATUS_META.map((s) => s.key));

  const [tgEnabled, setTgEnabled] = useState(true);
  const [tgChannelEnabled, setTgChannelEnabled] = useState(false);
  const [tgBotTokenInput, setTgBotTokenInput] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [tgThreadId, setTgThreadId] = useState("");
  const [tgChannelId, setTgChannelId] = useState("");

  const [waEnabled, setWaEnabled] = useState(false);
  const [waApiUrl, setWaApiUrl] = useState("");
  const [waApiTokenInput, setWaApiTokenInput] = useState("");
  const [waRecipients, setWaRecipients] = useState("");

  const applyServerConfigToForm = (cfg: ServerNotifyConfigPublic) => {
    setCloudCfg(cfg);
    setCronNotifyEnabled(Boolean(cfg.cronNotifyEnabled));
    setCloudStatuses(
      Array.isArray(cfg.notifyStatuses) && cfg.notifyStatuses.length
        ? cfg.notifyStatuses
        : ALL_STATUS_META.map((s) => s.key)
    );
    if (cfg.isAdmin) {
      setRadezeEmail(cfg.radezeEmail || "");
      setTgEnabled(Boolean(cfg.tgEnabled));
      setTgChannelEnabled(Boolean(cfg.tgChannelEnabled));
      setTgChatId(cfg.tgChatId || "");
      setTgThreadId(cfg.tgThreadId || "");
      setTgChannelId(cfg.tgChannelId || "");
      setWaEnabled(Boolean(cfg.waEnabled));
      setWaApiUrl(cfg.waApiUrl || "");
      setWaRecipients(cfg.waRecipients || "");
    }
    // Always clear write-only secret inputs after reload/save
    setTgBotTokenInput("");
    setWaApiTokenInput("");
    setRadezePasswordInput("");
  };

  const loadCloudConfig = async () => {
    setCloudLoading(true);
    try {
      const cfg = await fetchServerNotifyConfig(settings.workerUrl, session.sessionToken);
      applyServerConfigToForm(cfg);
    } catch (e: unknown) {
      setCloudStatusMsg({
        ok: false,
        text: e instanceof Error ? e.message : "Failed to load Cloudflare Vault settings",
      });
    } finally {
      setCloudLoading(false);
    }
  };

  useEffect(() => {
    loadCloudConfig();
  }, [settings.workerUrl, session.sessionToken]);

  const buildSavePayload = (overrides: Partial<SaveServerNotifyPayload> = {}): SaveServerNotifyPayload => ({
    cronNotifyEnabled,
    radezeEmail: radezeEmail.trim(),
    radezePassword: radezePasswordInput.trim() || undefined,
    tgEnabled,
    tgChannelEnabled,
    tgBotToken: tgBotTokenInput.trim() || undefined,
    tgChatId: tgChatId.trim(),
    tgThreadId: tgThreadId.trim(),
    tgChannelId: tgChannelId.trim(),
    waEnabled,
    waApiUrl: waApiUrl.trim(),
    waApiToken: waApiTokenInput.trim() || undefined,
    waRecipients: waRecipients.trim(),
    notifyStatuses: cloudStatuses,
    ...overrides,
  });

  const handleSaveCloudVault = async (overrides: Partial<SaveServerNotifyPayload> = {}) => {
    setCloudSaving(true);
    setCloudStatusMsg(null);
    try {
      const updated = await saveServerNotifyConfig(
        settings.workerUrl,
        session.sessionToken,
        buildSavePayload(overrides)
      );
      applyServerConfigToForm(updated);
      setCloudStatusMsg({
        ok: true,
        text: "Encrypted with AES-256-GCM & saved to Cloudflare KV Vault cleanly.",
      });
      return true;
    } catch (e: unknown) {
      setCloudStatusMsg({
        ok: false,
        text: e instanceof Error ? e.message : "Failed to save encrypted vault",
      });
      return false;
    } finally {
      setCloudSaving(false);
    }
  };

  const handleSaveAndTest = async (channel: "TELEGRAM" | "WHATSAPP") => {
    setTestingChannel(channel);
    setCloudStatusMsg(null);
    try {
      // Save current form values first so test always reflects what is shown on screen
      const updated = await saveServerNotifyConfig(
        settings.workerUrl,
        session.sessionToken,
        buildSavePayload()
      );
      applyServerConfigToForm(updated);

      const res = await sendTestAlertViaWorker(settings.workerUrl, session.sessionToken, channel);
      setCloudStatusMsg({
        ok: Boolean(res.ok),
        text: res.detail || res.error || `${channel} test completed.`,
      });
    } catch (e: unknown) {
      setCloudStatusMsg({
        ok: false,
        text: e instanceof Error ? e.message : `${channel} test failed`,
      });
    } finally {
      setTestingChannel(null);
    }
  };

  const toggleCloudStatus = (st: CaseStatus) => {
    setCloudStatuses((prev) => (prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st]));
  };

  const requestNotifPerm = async () => {
    if (typeof Notification === "undefined") {
      setMsg("Browser notifications not supported in this browser.");
      return;
    }
    const res = await Notification.requestPermission();
    setMsg(`Browser Notification permission: ${res}`);
  };

  const toggleLocalStatus = (st: CaseStatus) => {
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

  const isAdmin = Boolean(cloudCfg?.isAdmin ?? session.isAdmin);

  return (
    <div style={{ padding: 16, maxWidth: 860, margin: "0 auto", display: "grid", gap: 14 }}>
      {/* Connection & Security Card */}
      <div className="card" style={{ borderColor: "rgba(16, 185, 129, 0.45)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Shield size={18} color="#10B981" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span>Encrypted Session & Auto-ReLogin Active</span>
                <span style={badgeStyle(isAdmin)}>
                  {isAdmin ? "ADMIN ROLE (VAULT UNLOCKED)" : "VIEWER PASSCODE (READ-ONLY)"}
                </span>
              </div>
              <div style={{ fontSize: 12, color: "#94a3b8" }}>
                Signed in as <strong style={{ color: "#fff" }}>{session.email}</strong> via {settings.workerUrl}
              </div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={loadCloudConfig} className="pill-btn" disabled={cloudLoading}>
              <RefreshCw size={13} /> Sync Vault Status
            </button>
            <button
              onClick={onSignOut}
              className="pill-btn"
              style={{ borderColor: "#ff1744", color: "#ff8a80" }}
            >
              <LogOut size={13} /> Sign Out
            </button>
          </div>
        </div>
      </div>

      {/* Role Lock Banner for Non-Admin Passcode Sessions */}
      {!cloudLoading && !isAdmin && (
        <div className="card" style={{ borderColor: "rgba(255, 171, 64, 0.55)", background: "rgba(255, 171, 64, 0.08)" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <ShieldAlert size={20} color="#FFAB40" style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: 12.5, lineHeight: 1.45, color: "#f1f5f9" }}>
              <div style={{ fontWeight: 700, color: "#FFAB40", marginBottom: 4 }}>
                Telegram & WhatsApp Server Settings Locked for Shared Passcode Sessions
              </div>
              You signed in using the Clinic Passcode. For zero-trust security, viewing or modifying Telegram Bot Tokens, WhatsApp API keys, and Auto-ReLogin credentials requires signing in with your <strong>RadEze Email & Password</strong>.
              <div style={{ marginTop: 6, color: "#94a3b8" }}>
                Live Server Status: 24/7 Cron{" "}
                <strong style={{ color: cloudCfg?.cronNotifyEnabled ? "#10B981" : "#ff8a80" }}>
                  {cloudCfg?.cronNotifyEnabled ? "ON" : "OFF"}
                </strong>{" "}
                • Telegram{" "}
                <strong style={{ color: cloudCfg?.tgEnabled ? "#10B981" : "#94a3b8" }}>
                  {cloudCfg?.tgEnabled ? "ACTIVE" : "OFF"}
                </strong>{" "}
                • WhatsApp{" "}
                <strong style={{ color: cloudCfg?.waEnabled ? "#10B981" : "#94a3b8" }}>
                  {cloudCfg?.waEnabled ? "ACTIVE" : "OFF"}
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Cloud Vault Editor (24/7 Cron + Telegram + WhatsApp) */}
      {isAdmin && (
        <>
          {/* Telegram Configuration Card */}
          <div className="card" style={{ borderColor: "rgba(0, 229, 255, 0.35)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Send size={17} color="#00e5ff" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#00e5ff" }}>
                    Telegram 24/7 Cloud Notifications (Write-Only Encrypted Vault)
                  </div>
                  <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                    Merges seamlessly with Cloudflare Environment Secrets. Raw bot tokens never leave the server.
                  </div>
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={tgEnabled} onChange={(e) => setTgEnabled(e.target.checked)} />
                Enabled
              </label>
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label style={{ fontSize: 12, color: "#cbd5e1" }}>Telegram Bot Token (Write-Only)</label>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={badgeStyle(Boolean(cloudCfg?.tgBotTokenSet))}>
                      {cloudCfg?.tgBotTokenSet
                        ? `Configured (${cloudCfg.tgBotTokenSource}): ${cloudCfg.tgBotTokenMask}`
                        : "Not Configured"}
                    </span>
                    {cloudCfg?.tgBotTokenSource === "Encrypted Vault" && (
                      <button
                        type="button"
                        onClick={() => handleSaveCloudVault({ clearTgBotToken: true })}
                        className="pill-btn"
                        style={{ padding: "2px 7px", fontSize: 11, color: "#ff8a80" }}
                      >
                        Clear Override
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    cloudCfg?.tgBotTokenSet
                      ? `Leave blank to keep ${cloudCfg.tgBotTokenMask}`
                      : "Enter BotFather token (e.g. 123456789:AAH...)"
                  }
                  value={tgBotTokenInput}
                  onChange={(e) => setTgBotTokenInput(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "#cbd5e1", marginBottom: 4 }}>
                    Primary Chat / Group ID
                  </label>
                  <input
                    type="text"
                    placeholder="-1001234567890"
                    value={tgChatId}
                    onChange={(e) => setTgChatId(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "#cbd5e1", marginBottom: 4 }}>
                    Topic / Thread ID (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 42 (blank for Main chat)"
                    value={tgThreadId}
                    onChange={(e) => setTgThreadId(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: 10, alignItems: "end" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, paddingBottom: 8 }}>
                  <input
                    type="checkbox"
                    checked={tgChannelEnabled}
                    onChange={(e) => setTgChannelEnabled(e.target.checked)}
                  />
                  Mirror to Channel
                </label>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "#cbd5e1", marginBottom: 4 }}>
                    Secondary Channel ID (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="-1009876543210 or @channel"
                    value={tgChannelId}
                    onChange={(e) => setTgChannelId(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
                <button
                  type="button"
                  onClick={() => handleSaveAndTest("TELEGRAM")}
                  disabled={testingChannel !== null || cloudSaving}
                  className="pill-btn active"
                >
                  <Send size={13} /> {testingChannel === "TELEGRAM" ? "Sending Test..." : "Save & Send Test Telegram"}
                </button>
              </div>
            </div>
          </div>

          {/* WhatsApp Cloud API Card */}
          <div className="card" style={{ borderColor: "rgba(16, 185, 129, 0.35)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <MessageSquare size={17} color="#10B981" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#10B981" }}>
                    WhatsApp Business / Webhook Alerts (HTTPS SSRF-Protected)
                  </div>
                  <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                    Requires a public https:// Meta WhatsApp Cloud API or HTTPS relay endpoint.
                  </div>
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={waEnabled} onChange={(e) => setWaEnabled(e.target.checked)} />
                Enabled
              </label>
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "#cbd5e1", marginBottom: 4 }}>
                  WhatsApp Cloud API / Webhook URL (https://)
                </label>
                <input
                  type="url"
                  placeholder="https://graph.facebook.com/v19.0/YOUR_PHONE_NUMBER_ID/messages"
                  value={waApiUrl}
                  onChange={(e) => setWaApiUrl(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label style={{ fontSize: 12, color: "#cbd5e1" }}>API Bearer Token (Write-Only)</label>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={badgeStyle(Boolean(cloudCfg?.waApiTokenSet))}>
                      {cloudCfg?.waApiTokenSet
                        ? `Configured (${cloudCfg.waApiTokenSource}): ${cloudCfg.waApiTokenMask}`
                        : "Not Configured"}
                    </span>
                    {cloudCfg?.waApiTokenSource === "Encrypted Vault" && (
                      <button
                        type="button"
                        onClick={() => handleSaveCloudVault({ clearWaApiToken: true })}
                        className="pill-btn"
                        style={{ padding: "2px 7px", fontSize: 11, color: "#ff8a80" }}
                      >
                        Clear Override
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    cloudCfg?.waApiTokenSet
                      ? `Leave blank to keep ${cloudCfg.waApiTokenMask}`
                      : "Enter WhatsApp Bearer Token"
                  }
                  value={waApiTokenInput}
                  onChange={(e) => setWaApiTokenInput(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, color: "#cbd5e1", marginBottom: 4 }}>
                  Recipient Numbers (comma-separated with country code, no +)
                </label>
                <input
                  type="text"
                  placeholder="919876543210, 919988776655"
                  value={waRecipients}
                  onChange={(e) => setWaRecipients(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
                <button
                  type="button"
                  onClick={() => handleSaveAndTest("WHATSAPP")}
                  disabled={testingChannel !== null || cloudSaving}
                  className="pill-btn"
                  style={{ borderColor: "#10B981", color: "#6ee7b7" }}
                >
                  <MessageSquare size={13} />{" "}
                  {testingChannel === "WHATSAPP" ? "Sending Test..." : "Save & Send Test WhatsApp"}
                </button>
              </div>
            </div>
          </div>

          {/* 24/7 Cron Schedule, RadEze Auto-ReLogin & Server Trigger Filters */}
          <div className="card" style={{ borderColor: "rgba(139, 92, 246, 0.35)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <KeyRound size={17} color="#a78bfa" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#c4b5fd" }}>
                    24/7 Cloud Cron & RadEze Auto-ReLogin Credentials
                  </div>
                  <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                    Keeps RadEze authenticated every 1 minute even with all browsers closed.
                  </div>
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={cronNotifyEnabled}
                  onChange={(e) => setCronNotifyEnabled(e.target.checked)}
                />
                Cron Active
              </label>
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, color: "#cbd5e1", marginBottom: 4 }}>
                    RadEze Account Email
                  </label>
                  <input
                    type="email"
                    placeholder="doctor@scantrix.com"
                    value={radezeEmail}
                    onChange={(e) => setRadezeEmail(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <label style={{ fontSize: 12, color: "#cbd5e1" }}>RadEze Password (Write-Only)</label>
                    <span style={badgeStyle(Boolean(cloudCfg?.radezeAutoLoginSet))}>
                      {cloudCfg?.radezeAutoLoginSet ? `${cloudCfg.radezeCredSource}` : "Not Set"}
                    </span>
                  </div>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={
                      cloudCfg?.radezePasswordSet
                        ? `Leave blank to keep (${cloudCfg.radezePasswordMask})`
                        : "Enter RadEze password for auto re-login"
                    }
                    value={radezePasswordInput}
                    onChange={(e) => setRadezePasswordInput(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, color: "#cbd5e1", marginBottom: 6 }}>
                  Background Cloud Alert Status Triggers (Telegram & WhatsApp)
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ALL_STATUS_META.map((m) => {
                    const on = cloudStatuses.includes(m.key);
                    return (
                      <button
                        type="button"
                        key={m.key}
                        onClick={() => toggleCloudStatus(m.key)}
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

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, paddingTop: 6 }}>
                <button
                  type="button"
                  onClick={() => handleSaveCloudVault()}
                  disabled={cloudSaving || testingChannel !== null}
                  className="pill-btn active"
                  style={{ fontWeight: 700, padding: "8px 14px" }}
                >
                  <Save size={14} /> {cloudSaving ? "Encrypting & Saving..." : "Save All to Encrypted Cloudflare Vault"}
                </button>
                {cloudStatusMsg && (
                  <div style={{ fontSize: 12.5, color: cloudStatusMsg.ok ? "#10B981" : "#ff8a80", fontWeight: 600 }}>
                    {cloudStatusMsg.text}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Local Browser Sync & Alert Preferences */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, color: "#00e5ff", marginBottom: 10 }}>
          Live Browser UI Sync & In-App Notification Preferences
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

      {/* Browser UI Status Alert Filters */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, color: "#00e5ff", marginBottom: 8 }}>
          Browser Popup & Chime Status Filters
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {ALL_STATUS_META.map((m) => {
            const on = settings.notifyStatuses.includes(m.key);
            return (
              <button
                key={m.key}
                onClick={() => toggleLocalStatus(m.key)}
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
