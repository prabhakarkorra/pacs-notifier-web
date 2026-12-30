import React, { useMemo, useState } from "react";
import {
  Search,
  RefreshCw,
  ExternalLink,
  FileText,
  Share2,
  X,
  Clock,
  Layers,
} from "lucide-react";
import {
  ALL_STATUS_META,
  CaseStatus,
  DateFilterKey,
  PacsCase,
  STATUS_COLOR_MAP,
  STATUS_LABEL_MAP,
} from "../types";
import { StatusFlowChart } from "./StatusFlowChart";
import { fetchStudyLinks } from "../api/workerClient";
import { formatShortDateTime } from "../utils/dateFilters";

interface Props {
  cases: PacsCase[];
  dateKey: DateFilterKey;
  dateLabel: string;
  customStart: string;
  customEnd: string;
  onChangeDate: (key: DateFilterKey, cs?: string, ce?: string) => void;
  onRefresh: () => void;
  loading: boolean;
  compact: boolean;
  workerUrl: string;
  sessionToken: string;
  selectedCase: PacsCase | null;
  onSelectCase: (c: PacsCase | null) => void;
  onOpenShare: (c: PacsCase) => void;
}

export const WorklistView: React.FC<Props> = ({
  cases,
  dateKey,
  dateLabel,
  customStart,
  customEnd,
  onChangeDate,
  onRefresh,
  loading,
  compact,
  workerUrl,
  sessionToken,
  selectedCase,
  onSelectCase,
  onOpenShare,
}) => {
  const [search, setSearch] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<CaseStatus[]>([]);
  const [modalityFilter, setModalityFilter] = useState("ALL");
  const [centerFilter, setCenterFilter] = useState("ALL");
  const [doctorFilter, setDoctorFilter] = useState("ALL");
  const [openingLink, setOpeningLink] = useState(false);

  const nonStatusFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (q) {
        const hay = `${c.patientName} ${c.patientId} ${c.studyDescription} ${c.institutionName} ${c.doctorName} ${c.referringDoctor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (modalityFilter !== "ALL" && c.modality !== modalityFilter) return false;
      if (centerFilter !== "ALL" && c.institutionName !== centerFilter) return false;
      if (doctorFilter !== "ALL") {
        const docs = c.assignedDoctors.length ? c.assignedDoctors : [c.doctorName || "Unassigned"];
        if (!docs.includes(doctorFilter)) return false;
      }
      return true;
    });
  }, [cases, search, modalityFilter, centerFilter, doctorFilter]);

  const filtered = useMemo(() => {
    const list =
      selectedStatuses.length === 0
        ? nonStatusFiltered
        : nonStatusFiltered.filter((c) =>
            selectedStatuses.some((st) =>
              st === "CRITICAL" ? c.isUrgent || c.status === "CRITICAL" : c.status === st
            )
          );
    return [...list].sort((a, b) => b.receivedAtTimestamp - a.receivedAtTimestamp);
  }, [nonStatusFiltered, selectedStatuses]);

  const uniqueModalities = useMemo(
    () => Array.from(new Set(cases.map((c) => c.modality).filter(Boolean))).sort(),
    [cases]
  );
  const uniqueCenters = useMemo(
    () => Array.from(new Set(cases.map((c) => c.institutionName).filter(Boolean))).sort(),
    [cases]
  );
  const uniqueDoctors = useMemo(
    () =>
      Array.from(
        new Set(cases.flatMap((c) => (c.assignedDoctors.length ? c.assignedDoctors : [c.doctorName || "Unassigned"])))
      ).sort(),
    [cases]
  );

  const toggleStatus = (st: CaseStatus) => {
    setSelectedStatuses((prev) => (prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st]));
  };

  const openViewer = async (c: PacsCase) => {
    setOpeningLink(true);
    try {
      const { viewerUrl } = await fetchStudyLinks(workerUrl, sessionToken, c);
      window.open(viewerUrl, "_blank", "noopener,noreferrer");
    } finally {
      setOpeningLink(false);
    }
  };

  const openPdf = async (c: PacsCase) => {
    setOpeningLink(true);
    try {
      const { pdfUrl } = await fetchStudyLinks(workerUrl, sessionToken, c);
      if (pdfUrl) window.open(pdfUrl, "_blank", "noopener,noreferrer");
    } finally {
      setOpeningLink(false);
    }
  };

  return (
    <div style={{ paddingBottom: 24 }}>
      {/* Filters Bar */}
      <div
        style={{
          padding: "10px 16px",
          background: "#101524",
          borderBottom: "1px solid #25304c",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <div style={{ position: "relative", flex: "1 1 220px" }}>
            <Search
              size={14}
              color="#94a3b8"
              style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }}
            />
            <input
              type="text"
              placeholder="Search patient, ID, study, center, doctor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                width: "100%",
                padding: "7px 10px 7px 30px",
                borderRadius: 8,
                border: "1px solid #25304c",
                background: "#0b0e17",
                color: "#fff",
                fontSize: 12.5,
              }}
            />
          </div>

          <select
            value={dateKey}
            onChange={(e) => onChangeDate(e.target.value as DateFilterKey, customStart, customEnd)}
            className="pill-btn active"
          >
            <option value="TODAY">Today ({dateLabel})</option>
            <option value="YESTERDAY">Yesterday</option>
            <option value="3_DAYS">3 Days</option>
            <option value="7_DAYS">7 Days</option>
            <option value="THIS_MONTH">This Month</option>
            <option value="LAST_MONTH">Last Month</option>
            <option value="CUSTOM">Custom Range</option>
          </select>

          {dateKey === "CUSTOM" && (
            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <input
                type="date"
                value={customStart}
                onChange={(e) => onChangeDate("CUSTOM", e.target.value, customEnd)}
                className="pill-btn"
              />
              <span style={{ color: "#94a3b8", fontSize: 12 }}>→</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => onChangeDate("CUSTOM", customStart, e.target.value)}
                className="pill-btn"
              />
            </div>
          )}

          <select value={modalityFilter} onChange={(e) => setModalityFilter(e.target.value)} className="pill-btn">
            <option value="ALL">All Modalities</option>
            {uniqueModalities.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select value={centerFilter} onChange={(e) => setCenterFilter(e.target.value)} className="pill-btn">
            <option value="ALL">All Centers</option>
            {uniqueCenters.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)} className="pill-btn">
            <option value="ALL">All Doctors</option>
            {uniqueDoctors.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <button onClick={onRefresh} disabled={loading} className="pill-btn active">
            <RefreshCw size={13} className={loading ? "spin" : ""} /> Sync
          </button>
        </div>

        {/* All 9 Status Filter Pills */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button
            onClick={() => setSelectedStatuses([])}
            className={`pill-btn ${selectedStatuses.length === 0 ? "active" : ""}`}
            style={{ fontSize: 11.5 }}
          >
            Total ({nonStatusFiltered.length})
          </button>
          {ALL_STATUS_META.map((meta) => {
            const cnt = nonStatusFiltered.filter((c) =>
              meta.key === "CRITICAL" ? c.isUrgent || c.status === "CRITICAL" : c.status === meta.key
            ).length;
            const active = selectedStatuses.includes(meta.key);
            return (
              <button
                key={meta.key}
                onClick={() => toggleStatus(meta.key)}
                className="pill-btn"
                style={{
                  fontSize: 11.5,
                  borderColor: active ? meta.color : `${meta.color}44`,
                  background: active ? `${meta.color}28` : "#182035",
                  color: active ? "#fff" : meta.color,
                }}
              >
                {meta.label}: {cnt}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split Container (Right Drawer ONLY shows when a study is selected) */}
      <div className={`worklist-layout ${selectedCase ? "with-drawer" : ""}`}>
        <div style={{ display: "flex", flexDirection: "column", gap: compact ? 6 : 8 }}>
          {filtered.length === 0 ? (
            <div className="card" style={{ textAlign: "center", padding: 32, color: "#94a3b8" }}>
              {loading ? "Syncing live PACS studies..." : `No matching studies found in ${dateLabel}.`}
            </div>
          ) : (
            filtered.map((c) => {
              const color = STATUS_COLOR_MAP[c.status] || "#00e5ff";
              const isSelected = selectedCase?.studyInstanceUID === c.studyInstanceUID;
              return (
                <div
                  key={c.studyInstanceUID}
                  onClick={() => onSelectCase(c)}
                  className="card"
                  style={{
                    cursor: "pointer",
                    padding: compact ? "8px 12px" : "11px 14px",
                    borderColor: isSelected ? "#00e5ff" : c.isUrgent ? "rgba(255,23,68,0.5)" : "#25304c",
                    background: isSelected ? "rgba(0, 229, 255, 0.08)" : "#121726",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: "1 1 220px" }}>
                      <span
                        style={{
                          background: "rgba(0, 229, 255, 0.16)",
                          color: "#00e5ff",
                          fontWeight: 800,
                          fontSize: compact ? 10.5 : 11.5,
                          padding: "2px 7px",
                          borderRadius: 6,
                          flexShrink: 0,
                        }}
                      >
                        {c.modality}
                      </span>
                      <span style={{ fontWeight: 700, fontSize: compact ? 12.5 : 13.5, color: "#fff", wordBreak: "break-word" }}>
                        {c.patientName}
                      </span>
                      <span style={{ fontSize: 11, color: "#94a3b8" }}>({c.patientId})</span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      {(c.isUrgent || c.status === "CRITICAL") && (
                        <span
                          style={{
                            background: "#FF1744",
                            color: "#fff",
                            fontSize: 10,
                            fontWeight: 800,
                            padding: "2px 6px",
                            borderRadius: 5,
                          }}
                        >
                          STAT
                        </span>
                      )}
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color,
                          background: `${color}22`,
                          border: `1px solid ${color}88`,
                          padding: "2px 8px",
                          borderRadius: 6,
                        }}
                      >
                        {STATUS_LABEL_MAP[c.status]}
                      </span>
                    </div>
                  </div>

                  {/* Always show Study, Center, Doctor, Slices & Time cleanly */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "4px 12px",
                      marginTop: 5,
                      fontSize: compact ? 11 : 12,
                      color: "#cbd5e1",
                    }}
                  >
                    <span>📋 {c.studyDescription}</span>
                    <span style={{ color: "#94a3b8", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Layers size={12} /> {c.numberOfSeries} Ser / {c.numberOfInstances} Img
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "4px 12px",
                      marginTop: 4,
                      fontSize: compact ? 10.5 : 11.5,
                      color: "#94a3b8",
                    }}
                  >
                    <span>
                      🏥 {c.institutionName}
                      {c.assignedDoctors.length > 0 || c.doctorName
                        ? ` • 🩺 ${(c.assignedDoctors.length ? c.assignedDoctors.join(", ") : c.doctorName)}`
                        : " • Unassigned"}
                    </span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Clock size={11} /> {formatShortDateTime(c.receivedAtTimestamp)}
                      {c.totalTatMinutes != null ? ` • TAT ${Math.round(c.totalTatMinutes)}m` : ""}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right-side Case Inspector (Only visible when patient is selected) */}
        {selectedCase && (
          <div className="card" style={{ position: "sticky", top: 70, borderColor: "rgba(0, 229, 255, 0.45)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 8 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "#fff" }}>{selectedCase.patientName}</div>
                <div style={{ fontSize: 12, color: "#94a3b8" }}>
                  ID: {selectedCase.patientId} • {selectedCase.modality} • {selectedCase.numberOfSeries} Ser /{" "}
                  {selectedCase.numberOfInstances} Img
                </div>
              </div>
              <button
                onClick={() => onSelectCase(null)}
                className="pill-btn"
                style={{ padding: 5 }}
                aria-label="Close inspector"
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ marginTop: 12 }}>
              <StatusFlowChart status={selectedCase.status} isUrgent={selectedCase.isUrgent} />
            </div>

            <div
              style={{
                marginTop: 12,
                background: "#0b0e17",
                borderRadius: 10,
                padding: 10,
                fontSize: 12,
                display: "grid",
                gap: 5,
              }}
            >
              <div><strong style={{ color: "#94a3b8" }}>Study:</strong> {selectedCase.studyDescription}</div>
              <div><strong style={{ color: "#94a3b8" }}>Center:</strong> {selectedCase.institutionName}</div>
              <div>
                <strong style={{ color: "#94a3b8" }}>Radiologist:</strong>{" "}
                {selectedCase.assignedDoctors.join(", ") || selectedCase.doctorName || "Unassigned"}
              </div>
              {selectedCase.referringDoctor && (
                <div><strong style={{ color: "#94a3b8" }}>Referring Dr:</strong> {selectedCase.referringDoctor}</div>
              )}
              <div>
                <strong style={{ color: "#94a3b8" }}>Received:</strong> {formatShortDateTime(selectedCase.receivedAtTimestamp)}
              </div>
              {selectedCase.totalTatMinutes != null && (
                <div>
                  <strong style={{ color: "#94a3b8" }}>TAT / SLA:</strong>{" "}
                  {Math.round(selectedCase.totalTatMinutes)} mins (Target ≤ {selectedCase.slaLimitMinutes}m)
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              <button
                disabled={openingLink}
                onClick={() => openViewer(selectedCase)}
                className="pill-btn active"
                style={{ flex: "1 1 120px", justifyContent: "center", padding: "9px 10px" }}
              >
                <ExternalLink size={14} /> Open Viewer
              </button>
              {selectedCase.reportS3Key && (
                <button
                  disabled={openingLink}
                  onClick={() => openPdf(selectedCase)}
                  className="pill-btn"
                  style={{
                    flex: "1 1 120px",
                    justifyContent: "center",
                    padding: "9px 10px",
                    borderColor: "#00e676",
                    color: "#00e676",
                  }}
                >
                  <FileText size={14} /> Report PDF
                </button>
              )}
              <button
                onClick={() => onOpenShare(selectedCase)}
                className="pill-btn"
                style={{
                  flex: "1 1 120px",
                  justifyContent: "center",
                  padding: "9px 10px",
                  borderColor: "#a855f7",
                  color: "#c084fc",
                }}
              >
                <Share2 size={14} /> Share
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
