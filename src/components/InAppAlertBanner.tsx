import React from "react";
import { X, Activity } from "lucide-react";
import { CaseAlertEvent, STATUS_COLOR_MAP, STATUS_LABEL_MAP } from "../types";

interface Props {
  event: CaseAlertEvent | null;
  onDismiss: () => void;
  onOpenCase: (ev: CaseAlertEvent) => void;
}

export const InAppAlertBanner: React.FC<Props> = ({ event, onDismiss, onOpenCase }) => {
  if (!event) return null;
  const c = event.pacsCase;
  const accent = STATUS_COLOR_MAP[event.newStatus] || "#00e5ff";
  const isStat = c.isUrgent || c.status === "CRITICAL";

  return (
    <div
      onClick={() => onOpenCase(event)}
      style={{
        position: "fixed",
        top: 14,
        right: 14,
        left: 14,
        maxWidth: 460,
        marginLeft: "auto",
        zIndex: 80,
        background: "#121726",
        border: `2px solid ${isStat ? "#FF1744" : accent}`,
        borderRadius: 14,
        padding: 12,
        boxShadow: "0 16px 40px rgba(0, 0, 0, 0.55)",
        cursor: "pointer",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Activity size={16} color={accent} />
          <span style={{ fontWeight: 800, fontSize: 13 }}>
            {event.type === "NEW" ? "🆕 New PACS Study" : "🔄 Status Updated"}
          </span>
          {isStat && (
            <span
              style={{
                background: "#FF1744",
                color: "#fff",
                fontSize: 10,
                fontWeight: 800,
                padding: "1px 6px",
                borderRadius: 5,
              }}
            >
              STAT
            </span>
          )}
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          style={{
            background: "transparent",
            border: "none",
            color: "#94a3b8",
            cursor: "pointer",
            padding: 2,
          }}
          aria-label="Close popup"
        >
          <X size={16} />
        </button>
      </div>

      <div style={{ marginTop: 6, fontWeight: 700, fontSize: 13.5, color: "#fff" }}>
        {c.patientName} <span style={{ color: "#94a3b8", fontWeight: 500, fontSize: 11.5 }}>({c.patientId})</span>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6, alignItems: "center" }}>
        {event.type === "STATUS_CHANGE" && event.oldStatus ? (
          <span style={{ fontSize: 11, fontWeight: 700, color: accent }}>
            {STATUS_LABEL_MAP[event.oldStatus]} ➔ {STATUS_LABEL_MAP[event.newStatus]}
          </span>
        ) : (
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: accent,
              background: `${accent}22`,
              padding: "1px 7px",
              borderRadius: 5,
            }}
          >
            {STATUS_LABEL_MAP[event.newStatus]}
          </span>
        )}
        <span style={{ fontSize: 11, color: "#00e5ff", fontWeight: 700 }}>
          {c.modality} • {c.numberOfSeries} Ser / {c.numberOfInstances} Img
        </span>
      </div>

      <div style={{ fontSize: 12, color: "#cbd5e1", marginTop: 4 }}>{c.studyDescription}</div>
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 3 }}>
        🏥 {c.institutionName}
        {c.doctorName ? ` • 🩺 ${c.doctorName}` : ""}
      </div>
    </div>
  );
};
