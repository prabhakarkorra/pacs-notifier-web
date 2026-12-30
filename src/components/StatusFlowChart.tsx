import React from "react";
import { Check, AlertTriangle, XCircle } from "lucide-react";
import { CaseStatus, STATUS_COLOR_MAP, STATUS_LABEL_MAP } from "../types";

const MAIN_STEPS: { status: CaseStatus; short: string }[] = [
  { status: "INCOMING", short: "Incm" },
  { status: "UNASSIGNED", short: "Unasg" },
  { status: "PENDING", short: "Pend" },
  { status: "PRELIMINARY", short: "Prelim" },
  { status: "COMPLETED", short: "Done" },
  { status: "REVIEWED", short: "Rev" },
];

export const StatusFlowChart: React.FC<{ status: CaseStatus; isUrgent: boolean }> = ({ status, isUrgent }) => {
  const effectiveIndex = (() => {
    switch (status) {
      case "INCOMING":
        return 0;
      case "UNASSIGNED":
      case "QUERY":
      case "CRITICAL":
        return 1;
      case "PENDING":
        return 2;
      case "PRELIMINARY":
        return 3;
      case "COMPLETED":
        return 4;
      case "REVIEWED":
        return 5;
      case "REMOVED":
        return -1;
    }
  })();

  const activeColor = STATUS_COLOR_MAP[status] || "#00e5ff";

  return (
    <div
      style={{
        background: "#161d30",
        border: `1px solid ${activeColor}55`,
        borderRadius: 12,
        padding: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: "#e2e8f0" }}>Workflow Status Flow</span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            color: activeColor,
            background: `${activeColor}22`,
            border: `1px solid ${activeColor}`,
            borderRadius: 999,
            padding: "2px 9px",
          }}
        >
          {effectiveIndex >= 0 ? `Step ${effectiveIndex + 1}/6 • ${STATUS_LABEL_MAP[status]}` : STATUS_LABEL_MAP[status]}
        </span>
      </div>

      {status === "REMOVED" ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#94a3b8", fontSize: 12 }}>
          <XCircle size={16} color="#78909C" /> Study is currently marked as Removed
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {MAIN_STEPS.map((step, idx) => {
            const isCompleted = idx < effectiveIndex;
            const isCurrent = idx === effectiveIndex;
            const nodeColor = isCompleted ? "#10B981" : isCurrent ? activeColor : "#334155";
            return (
              <React.Fragment key={step.status}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 38 }}>
                  <div
                    className={isCurrent ? "pulse-ring" : ""}
                    style={{
                      width: isCurrent ? 28 : 22,
                      height: isCurrent ? 28 : 22,
                      borderRadius: "50%",
                      background: isCompleted ? "#10B981" : isCurrent ? `${activeColor}33` : "#0f172a",
                      border: `2px solid ${nodeColor}`,
                      display: "grid",
                      placeItems: "center",
                    }}
                  >
                    {isCompleted ? (
                      <Check size={13} color="#06281c" strokeWidth={3} />
                    ) : isCurrent ? (
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: "50%",
                          background: activeColor,
                        }}
                      />
                    ) : (
                      <span style={{ fontSize: 9, color: "#64748b", fontWeight: 700 }}>{idx + 1}</span>
                    )}
                  </div>
                  <span
                    style={{
                      marginTop: 5,
                      fontSize: 10,
                      fontWeight: isCurrent ? 800 : 600,
                      color: isCompleted ? "#10B981" : isCurrent ? activeColor : "#64748b",
                    }}
                  >
                    {step.short}
                  </span>
                </div>
                {idx < MAIN_STEPS.length - 1 && (
                  <div
                    style={{
                      flex: 1,
                      height: 3,
                      borderRadius: 999,
                      marginTop: 12,
                      background: idx < effectiveIndex ? "#10B981" : "#25304c",
                    }}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {(status === "QUERY" || isUrgent || status === "CRITICAL") && (
        <div
          style={{
            marginTop: 10,
            padding: "6px 8px",
            borderRadius: 8,
            background: "rgba(255, 214, 0, 0.12)",
            border: "1px solid rgba(255, 214, 0, 0.35)",
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontSize: 11,
            color: status === "QUERY" ? "#FFD600" : "#FF1744",
            fontWeight: 700,
          }}
        >
          <AlertTriangle size={14} />
          {status === "QUERY" ? "Clinical Query Active — Review Needed" : "STAT Priority Case — 60m SLA Target"}
        </div>
      )}
    </div>
  );
};
