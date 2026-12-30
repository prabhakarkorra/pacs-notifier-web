import React, { useState } from "react";
import { Lock, ShieldCheck, KeyRound, Server } from "lucide-react";
import { checkWorkerHealth, loginViaWorker } from "../api/workerClient";
import { StoredSession } from "../storage/prefs";

interface Props {
  initialWorkerUrl: string;
  onSuccess: (workerUrl: string, session: StoredSession, remember: boolean) => void;
}

export const LoginModal: React.FC<Props> = ({ initialWorkerUrl, onSuccess }) => {
  const [workerUrl, setWorkerUrl] = useState(initialWorkerUrl);
  const [mode, setMode] = useState<"PASSCODE" | "RADEZE">("RADEZE");
  const [passcode, setPasscode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [healthStatus, setHealthStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const testHealth = async () => {
    setError(null);
    setHealthStatus("Checking Worker...");
    try {
      const res = await checkWorkerHealth(workerUrl);
      setHealthStatus(res.ok ? "Worker online & Cron ready" : "Worker error");
    } catch (e: unknown) {
      setHealthStatus(null);
      setError(e instanceof Error ? e.message : "Failed to reach Worker URL");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const payload =
        mode === "PASSCODE"
          ? { passcode }
          : { email, password };
      const res = await loginViaWorker(workerUrl, payload);
      onSuccess(
        workerUrl.trim().replace(/\/+$/, ""),
        {
          sessionToken: res.sessionToken,
          email: res.user.email,
          userName: res.user.userName,
          userRole: res.user.userRole,
          companyId: res.user.companyId,
          isAdmin: Boolean(res.user.isAdmin),
        },
        remember
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <form
        onSubmit={handleSubmit}
        className="card"
        style={{ width: "100%", maxWidth: 440, borderColor: "rgba(0, 229, 255, 0.35)" }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <ShieldCheck size={24} color="#00e5ff" />
          <div>
            <div style={{ fontWeight: 800, fontSize: 17 }}>RadEze PACS Live Console</div>
            <div style={{ fontSize: 12, color: "#94a3b8" }}>
              Zero-Cost Encrypted Cloudflare Proxy + Auto Re-Login
            </div>
          </div>
        </div>

        <label style={{ display: "block", fontSize: 12, color: "#94a3b8", marginTop: 14, marginBottom: 4 }}>
          Cloudflare Worker URL (HTTPS)
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            type="url"
            required
            placeholder="https://pacs-notifier-worker.YOUR-SUBDOMAIN.workers.dev"
            value={workerUrl}
            onChange={(e) => setWorkerUrl(e.target.value)}
            style={{
              flex: 1,
              padding: "9px 10px",
              borderRadius: 8,
              border: "1px solid #25304c",
              background: "#0b0e17",
              color: "#f8fafc",
              fontSize: 13,
            }}
          />
          <button type="button" onClick={testHealth} className="pill-btn">
            <Server size={14} /> Check
          </button>
        </div>
        {healthStatus && (
          <div style={{ fontSize: 11.5, color: "#00e676", marginTop: 4 }}>{healthStatus}</div>
        )}

        <div style={{ display: "flex", gap: 6, marginTop: 14 }}>
          <button
            type="button"
            onClick={() => setMode("RADEZE")}
            className={`pill-btn ${mode === "RADEZE" ? "active" : ""}`}
            style={{ flex: 1, justifyContent: "center", padding: "8px" }}
          >
            <Lock size={13} /> RadEze Login
          </button>
          <button
            type="button"
            onClick={() => setMode("PASSCODE")}
            className={`pill-btn ${mode === "PASSCODE" ? "active" : ""}`}
            style={{ flex: 1, justifyContent: "center", padding: "8px" }}
          >
            <KeyRound size={13} /> Clinic Passcode
          </button>
        </div>

        {mode === "RADEZE" ? (
          <>
            <label style={{ display: "block", fontSize: 12, color: "#94a3b8", marginTop: 12, marginBottom: 4 }}>
              RadEze Email
            </label>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="doctor@scantrix.com"
              style={{
                width: "100%",
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid #25304c",
                background: "#0b0e17",
                color: "#f8fafc",
              }}
            />
            <label style={{ display: "block", fontSize: 12, color: "#94a3b8", marginTop: 10, marginBottom: 4 }}>
              RadEze Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              style={{
                width: "100%",
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid #25304c",
                background: "#0b0e17",
                color: "#f8fafc",
              }}
            />
          </>
        ) : (
          <>
            <label style={{ display: "block", fontSize: 12, color: "#94a3b8", marginTop: 12, marginBottom: 4 }}>
              Worker Access Passcode (`WORKER_PASSCODE`)
            </label>
            <input
              type="password"
              required
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter clinic passcode"
              style={{
                width: "100%",
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid #25304c",
                background: "#0b0e17",
                color: "#f8fafc",
              }}
            />
          </>
        )}

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginTop: 12,
            fontSize: 12,
            color: "#94a3b8",
            cursor: "pointer",
          }}
        >
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Keep 24h signed session on this trusted device (never saves your password in browser)
        </label>

        {error && (
          <div
            style={{
              marginTop: 10,
              padding: "8px 10px",
              borderRadius: 8,
              background: "rgba(255, 23, 68, 0.14)",
              border: "1px solid rgba(255, 23, 68, 0.4)",
              color: "#ff8a80",
              fontSize: 12,
            }}
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          style={{
            width: "100%",
            marginTop: 14,
            padding: "10px 14px",
            borderRadius: 10,
            border: "none",
            background: "linear-gradient(135deg, #00e5ff, #3b82f6)",
            color: "#04101f",
            fontWeight: 800,
            fontSize: 14,
            cursor: loading ? "wait" : "pointer",
          }}
        >
          {loading ? "Authenticating Securely..." : "Connect & Launch Live PACS"}
        </button>
      </form>
    </div>
  );
};
