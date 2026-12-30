import React, { useState } from "react";
import { X, Send, Copy, ExternalLink, MessageCircle } from "lucide-react";
import { PacsCase } from "../types";
import { fetchStudyLinks, shareToTelegramViaWorker, shortenUrlViaWorker } from "../api/workerClient";

interface Props {
  pacsCase: PacsCase;
  workerUrl: string;
  sessionToken: string;
  onClose: () => void;
}

export const ShareModal: React.FC<Props> = ({ pacsCase, workerUrl, sessionToken, onClose }) => {
  const [includeViewer, setIncludeViewer] = useState(true);
  const [includeReport, setIncludeReport] = useState(Boolean(pacsCase.reportS3Key));
  const [validity, setValidity] = useState("24 Hours");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [whatsAppPhone, setWhatsAppPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const buildShortPlainText = async (): Promise<string> => {
    const links = await fetchStudyLinks(workerUrl, sessionToken, pacsCase);
    const shortViewer = includeViewer ? await shortenUrlViaWorker(workerUrl, sessionToken, links.viewerUrl) : null;
    const shortPdf =
      includeReport && links.pdfUrl
        ? await shortenUrlViaWorker(workerUrl, sessionToken, links.pdfUrl)
        : null;

    return [
      "*SCANTRIX TEAM*",
      `Patient: ${pacsCase.patientName} (${pacsCase.patientId})`,
      `Modality: ${pacsCase.modality} • ${pacsCase.studyDescription}`,
      shortViewer ? `🔗 Click to View: ${shortViewer}` : "",
      includeReport ? (shortPdf ? `📄 Click to Report: ${shortPdf}` : "📄 Report: Not released yet") : "",
      `⏳ Link Validity: ${validity}`,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const handleTelegram = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await shareToTelegramViaWorker(workerUrl, sessionToken, {
        pacsCase,
        includeViewer,
        includeReport,
        telegramChatId: telegramChatId.trim() || undefined,
        validity,
      });
      setFeedback(res.results.join(", "));
    } catch (e: unknown) {
      setFeedback(e instanceof Error ? e.message : "Telegram dispatch failed");
    } finally {
      setBusy(false);
    }
  };

  const handleWhatsApp = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const text = await buildShortPlainText();
      const cleanPhone = whatsAppPhone.replace(/[^\d]/g, "");
      const waUrl = cleanPhone
        ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(text)}`
        : `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
      window.open(waUrl, "_blank", "noopener,noreferrer");
      setFeedback("WhatsApp compose opened with instant short links");
    } catch (e: unknown) {
      setFeedback(e instanceof Error ? e.message : "Share failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const text = await buildShortPlainText();
      await navigator.clipboard.writeText(text);
      setFeedback("Copied compact Click to View / Report links to clipboard!");
    } catch {
      setFeedback("Clipboard access blocked by browser");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(0,0,0,0.68)",
        display: "grid",
        placeItems: "center",
        padding: 16,
      }}
    >
      <div className="card" style={{ width: "100%", maxWidth: 440, borderColor: "rgba(0,229,255,0.4)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontWeight: 800, color: "#00e5ff", fontSize: 15 }}>SCANTRIX TEAM • Share</div>
            <div style={{ fontSize: 12, color: "#94a3b8" }}>
              {pacsCase.patientName} • {pacsCase.modality}
            </div>
          </div>
          <button
            onClick={onClose}
            style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer" }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
          <button
            onClick={() => setIncludeViewer((v) => !v)}
            className={`pill-btn ${includeViewer ? "active" : ""}`}
            style={{ flex: 1, justifyContent: "center" }}
          >
            🔬 DICOM Viewer
          </button>
          <button
            onClick={() => setIncludeReport((v) => !v)}
            className={`pill-btn ${includeReport ? "active" : ""}`}
            style={{ flex: 1, justifyContent: "center" }}
          >
            📄 Report PDF
          </button>
        </div>

        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 11.5, color: "#94a3b8", marginBottom: 4 }}>Link Validity</div>
          <div style={{ display: "flex", gap: 6 }}>
            {["12 Hours", "24 Hours", "48 Hours", "7 Days"].map((opt) => (
              <button
                key={opt}
                onClick={() => setValidity(opt)}
                className={`pill-btn ${validity === opt ? "active" : ""}`}
                style={{ flex: 1, justifyContent: "center", fontSize: 11 }}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <input
            type="text"
            placeholder="Optional Telegram Chat ID (uses Worker default if blank)"
            value={telegramChatId}
            onChange={(e) => setTelegramChatId(e.target.value)}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid #25304c",
              background: "#0b0e17",
              color: "#fff",
              fontSize: 12,
              marginBottom: 8,
            }}
          />
          <input
            type="text"
            placeholder="Optional WhatsApp Phone (e.g. 919876543210)"
            value={whatsAppPhone}
            onChange={(e) => setWhatsAppPhone(e.target.value)}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid #25304c",
              background: "#0b0e17",
              color: "#fff",
              fontSize: 12,
            }}
          />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
          <button
            disabled={busy}
            onClick={handleTelegram}
            className="pill-btn active"
            style={{ justifyContent: "center", padding: "9px 10px" }}
          >
            <Send size={14} /> Send Telegram
          </button>
          <button
            disabled={busy}
            onClick={handleWhatsApp}
            className="pill-btn"
            style={{
              justifyContent: "center",
              padding: "9px 10px",
              borderColor: "rgba(37, 211, 102, 0.5)",
              color: "#25D366",
            }}
          >
            <MessageCircle size={14} /> WhatsApp <ExternalLink size={12} />
          </button>
        </div>

        <button
          disabled={busy}
          onClick={handleCopy}
          className="pill-btn"
          style={{ width: "100%", justifyContent: "center", marginTop: 8, padding: "8px" }}
        >
          <Copy size={14} /> Copy Clean Text (Click to View / Report)
        </button>

        {feedback && (
          <div style={{ marginTop: 10, fontSize: 12, color: "#00e676", textAlign: "center" }}>{feedback}</div>
        )}
      </div>
    </div>
  );
};
