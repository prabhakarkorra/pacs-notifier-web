import React, { useMemo, useRef, useState } from "react";
import { Play, Pause, Eye, EyeOff, Download, SlidersHorizontal } from "lucide-react";
import {
  ALL_STATUS_META,
  CaseStatus,
  DashboardCardConfig,
  DateFilterKey,
  PacsCase,
  STATUS_COLOR_MAP,
  STATUS_LABEL_MAP,
} from "../types";

interface Props {
  cases: PacsCase[];
  dateKey: DateFilterKey;
  customStart: string;
  customEnd: string;
  onChangeDate: (k: DateFilterKey, cs?: string, ce?: string) => void;
  cards: DashboardCardConfig[];
  onUpdateCards: (next: DashboardCardConfig[]) => void;
  liveAutoRefresh: boolean;
  onToggleLiveRefresh: () => void;
}

export const DashboardView: React.FC<Props> = ({
  cases,
  dateKey,
  customStart,
  customEnd,
  onChangeDate,
  cards,
  onUpdateCards,
  liveAutoRefresh,
  onToggleLiveRefresh,
}) => {
  const [selectedStatuses, setSelectedStatuses] = useState<CaseStatus[]>([]);
  const [modalityFilter, setModalityFilter] = useState("ALL");
  const [centerFilter, setCenterFilter] = useState("ALL");
  const [doctorFilter, setDoctorFilter] = useState("ALL");
  const [showManager, setShowManager] = useState(false);

  // Store per-card frozen snapshot when individual card is paused
  const frozenRef = useRef<Record<string, PacsCase[]>>({});

  const liveFiltered = useMemo(() => {
    return cases.filter((c) => {
      if (modalityFilter !== "ALL" && c.modality !== modalityFilter) return false;
      if (centerFilter !== "ALL" && c.institutionName !== centerFilter) return false;
      if (doctorFilter !== "ALL") {
        const docs = c.assignedDoctors.length ? c.assignedDoctors : [c.doctorName || "Unassigned"];
        if (!docs.includes(doctorFilter)) return false;
      }
      if (selectedStatuses.length > 0) {
        const ok = selectedStatuses.some((st) =>
          st === "CRITICAL" ? c.isUrgent || c.status === "CRITICAL" : c.status === st
        );
        if (!ok) return false;
      }
      return true;
    });
  }, [cases, modalityFilter, centerFilter, doctorFilter, selectedStatuses]);

  const modalities = useMemo(() => Array.from(new Set(cases.map((c) => c.modality).filter(Boolean))).sort(), [cases]);
  const centers = useMemo(() => Array.from(new Set(cases.map((c) => c.institutionName).filter(Boolean))).sort(), [cases]);
  const doctors = useMemo(
    () =>
      Array.from(new Set(cases.flatMap((c) => (c.assignedDoctors.length ? c.assignedDoctors : [c.doctorName || "Unassigned"])))).sort(),
    [cases]
  );

  const exportCsv = () => {
    const header = ["Patient", "ID", "Modality", "Status", "STAT", "Study", "Center", "Doctor", "Slices", "TAT_Mins"];
    const rows = liveFiltered.map((c) => [
      `"${c.patientName.replace(/"/g, '""')}"`,
      `"${c.patientId}"`,
      c.modality,
      STATUS_LABEL_MAP[c.status],
      c.isUrgent ? "STAT" : "Routine",
      `"${c.studyDescription.replace(/"/g, '""')}"`,
      `"${c.institutionName.replace(/"/g, '""')}"`,
      `"${(c.assignedDoctors.join("; ") || c.doctorName || "Unassigned").replace(/"/g, '""')}"`,
      c.numberOfInstances,
      c.totalTatMinutes != null ? Math.round(c.totalTatMinutes) : "",
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pacs_dashboard_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleCardProp = (id: string, key: "isVisible" | "isPaused") => {
    onUpdateCards(cards.map((c) => (c.id === id ? { ...c, [key]: !c[key] } : c)));
  };

  return (
    <div style={{ paddingBottom: 30 }}>
      {/* Top Filter & Control Strip */}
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
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <select
              value={dateKey}
              onChange={(e) => onChangeDate(e.target.value as DateFilterKey, customStart, customEnd)}
              className="pill-btn active"
            >
              <option value="TODAY">Today</option>
              <option value="YESTERDAY">Yesterday</option>
              <option value="3_DAYS">3 Days</option>
              <option value="7_DAYS">7 Days</option>
              <option value="THIS_MONTH">This Month</option>
              <option value="LAST_MONTH">Last Month</option>
              <option value="CUSTOM">Custom</option>
            </select>

            <select value={modalityFilter} onChange={(e) => setModalityFilter(e.target.value)} className="pill-btn">
              <option value="ALL">All Modalities</option>
              {modalities.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <select value={centerFilter} onChange={(e) => setCenterFilter(e.target.value)} className="pill-btn">
              <option value="ALL">All Centers</option>
              {centers.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)} className="pill-btn">
              <option value="ALL">All Doctors</option>
              {doctors.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <button
              onClick={onToggleLiveRefresh}
              className="pill-btn"
              style={{
                borderColor: liveAutoRefresh ? "#10B981" : "#F59E0B",
                color: liveAutoRefresh ? "#10B981" : "#F59E0B",
                background: liveAutoRefresh ? "rgba(16,185,129,0.14)" : "rgba(245,158,11,0.14)",
              }}
            >
              {liveAutoRefresh ? <Play size={12} /> : <Pause size={12} />}
              {liveAutoRefresh ? "Live Auto-Sync" : "Paused"}
            </button>
            <button onClick={() => setShowManager((v) => !v)} className={`pill-btn ${showManager ? "active" : ""}`}>
              <SlidersHorizontal size={13} /> Show / Hide / Stop Charts
            </button>
            <button onClick={exportCsv} className="pill-btn">
              <Download size={13} /> Export CSV
            </button>
          </div>
        </div>

        {showManager && (
          <div className="card" style={{ background: "#0b0e17", padding: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <strong style={{ fontSize: 12, color: "#00e5ff" }}>Dashboard Card Controls (Show/Hide & Start/Stop)</strong>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="pill-btn"
                  style={{ fontSize: 11, color: "#10B981" }}
                  onClick={() => onUpdateCards(cards.map((c) => ({ ...c, isVisible: true, isPaused: false })))}
                >
                  Show & Start All
                </button>
                <button
                  className="pill-btn"
                  style={{ fontSize: 11, color: "#F59E0B" }}
                  onClick={() => onUpdateCards(cards.map((c) => ({ ...c, isPaused: true })))}
                >
                  Stop All
                </button>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 6 }}>
              {cards.map((card) => (
                <div
                  key={card.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "6px 8px",
                    borderRadius: 8,
                    background: "#182035",
                    border: `1px solid ${card.isVisible ? "#25304c" : "#1e293b"}`,
                  }}
                >
                  <span style={{ fontSize: 11.5, color: card.isVisible ? "#fff" : "#64748b" }}>{card.title}</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      onClick={() => toggleCardProp(card.id, "isPaused")}
                      style={{ background: "transparent", border: "none", cursor: "pointer", color: card.isPaused ? "#F59E0B" : "#10B981" }}
                      title={card.isPaused ? "Start live updates" : "Stop / freeze card"}
                    >
                      {card.isPaused ? <Play size={14} /> : <Pause size={14} />}
                    </button>
                    <button
                      onClick={() => toggleCardProp(card.id, "isVisible")}
                      style={{ background: "transparent", border: "none", cursor: "pointer", color: card.isVisible ? "#00e5ff" : "#64748b" }}
                      title={card.isVisible ? "Hide card" : "Show card"}
                    >
                      {card.isVisible ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Cards Grid */}
      <div className="dash-grid">
        {cards
          .filter((card) => card.isVisible)
          .map((card) => {
            if (!card.isPaused || !frozenRef.current[card.id]) {
              frozenRef.current[card.id] = liveFiltered;
            }
            const cardCases = card.isPaused ? frozenRef.current[card.id] : liveFiltered;
            const spanClass = card.width === "FULL" ? "dash-span-full" : "";

            return (
              <div
                key={card.id}
                className={`card ${spanClass}`}
                style={{ borderColor: card.isPaused ? "rgba(245, 158, 11, 0.55)" : "#25304c" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 13.5, color: "#00e5ff" }}>
                    {card.title} {card.isPaused ? "⏸ (Paused)" : ""}
                  </span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      onClick={() => toggleCardProp(card.id, "isPaused")}
                      style={{ background: "transparent", border: "none", cursor: "pointer", color: card.isPaused ? "#10B981" : "#94a3b8" }}
                      title={card.isPaused ? "Start card" : "Stop card"}
                    >
                      {card.isPaused ? <Play size={13} /> : <Pause size={13} />}
                    </button>
                    <button
                      onClick={() => toggleCardProp(card.id, "isVisible")}
                      style={{ background: "transparent", border: "none", cursor: "pointer", color: "#94a3b8" }}
                      title="Hide card"
                    >
                      <EyeOff size={13} />
                    </button>
                  </div>
                </div>
                {renderCardBody(card.type, cardCases, selectedStatuses, (st) =>
                  setSelectedStatuses((p) => (p.includes(st) ? p.filter((x) => x !== st) : [...p, st]))
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
};

function renderCardBody(
  type: DashboardCardConfig["type"],
  cases: PacsCase[],
  selectedStatuses: CaseStatus[],
  onToggleStatus: (st: CaseStatus) => void
) {
  const total = cases.length;
  const doneRev = cases.filter((c) => c.status === "COMPLETED" || c.status === "REVIEWED").length;
  const pctTurnaround = total ? Math.round((doneRev * 100) / total) : 0;

  switch (type) {
    case "EXECUTIVE_OVERVIEW": {
      const t = Math.max(total, 1);
      return (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }}>
            <span style={{ color: "#94a3b8" }}>Total Studies: <strong style={{ color: "#fff" }}>{total}</strong></span>
            <span style={{ color: "#10B981", fontWeight: 700 }}>{pctTurnaround}% Turnaround</span>
          </div>
          <div style={{ display: "flex", height: 14, borderRadius: 8, overflow: "hidden", background: "#1e293b" }}>
            {ALL_STATUS_META.filter((m) => m.key !== "CRITICAL").map((m) => {
              const cnt = cases.filter((c) => c.status === m.key).length;
              if (!cnt) return null;
              return <div key={m.key} style={{ width: `${(cnt / t) * 100}%`, background: m.color }} title={`${m.label}: ${cnt}`} />;
            })}
          </div>
        </div>
      );
    }

    case "STATUS_GRID": {
      return (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(84px, 1fr))", gap: 6 }}>
          {ALL_STATUS_META.map((m) => {
            const cnt = cases.filter((c) => (m.key === "CRITICAL" ? c.isUrgent || c.status === "CRITICAL" : c.status === m.key)).length;
            const active = selectedStatuses.includes(m.key);
            return (
              <button
                key={m.key}
                onClick={() => onToggleStatus(m.key)}
                style={{
                  background: active ? `${m.color}28` : "#0b0e17",
                  border: `1px solid ${active ? m.color : "#25304c"}`,
                  borderRadius: 10,
                  padding: "8px 4px",
                  cursor: "pointer",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 18, fontWeight: 800, color: m.color }}>{cnt}</div>
                <div style={{ fontSize: 10.5, color: "#94a3b8" }}>{m.label}</div>
              </button>
            );
          })}
        </div>
      );
    }

    case "STATUS_DONUT": {
      const sliceStatuses = ALL_STATUS_META.filter((m) => m.key !== "CRITICAL");
      const sum = Math.max(sliceStatuses.reduce((s, m) => s + cases.filter((c) => c.status === m.key).length, 0), 1);
      let acc = 0;
      const r = 42;
      const circ = 2 * Math.PI * r;
      return (
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <svg width="110" height="110" viewBox="0 0 110 110">
            <circle cx="55" cy="55" r={r} fill="none" stroke="#1e293b" strokeWidth="14" />
            {sliceStatuses.map((m) => {
              const cnt = cases.filter((c) => c.status === m.key).length;
              if (!cnt) return null;
              const dash = (cnt / sum) * circ;
              const offset = -(acc / sum) * circ;
              acc += cnt;
              return (
                <circle
                  key={m.key}
                  cx="55"
                  cy="55"
                  r={r}
                  fill="none"
                  stroke={m.color}
                  strokeWidth="14"
                  strokeDasharray={`${dash} ${circ}`}
                  strokeDashoffset={offset}
                  transform="rotate(-90 55 55)"
                />
              );
            })}
            <text x="55" y="59" textAnchor="middle" fill="#fff" fontSize="16" fontWeight="800">{total}</text>
          </svg>
          <div style={{ flex: 1, minWidth: 150, display: "grid", gap: 3 }}>
            {ALL_STATUS_META.map((m) => {
              const cnt = cases.filter((c) => (m.key === "CRITICAL" ? c.isUrgent || c.status === "CRITICAL" : c.status === m.key)).length;
              return (
                <div key={m.key} style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                  <span style={{ color: cnt ? "#e2e8f0" : "#64748b" }}>● {m.label}</span>
                  <strong style={{ color: cnt ? m.color : "#64748b" }}>{cnt}</strong>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    case "HOURLY_INFLOW": {
      const bins = Array(12).fill(0);
      cases.forEach((c) => {
        const hr = new Date(c.receivedAtTimestamp).getHours();
        bins[Math.floor(hr / 2)]++;
      });
      const max = Math.max(...bins, 1);
      return (
        <div style={{ display: "flex", alignItems: "flex-end", gap: 5, height: 100, paddingTop: 14 }}>
          {bins.map((cnt, idx) => (
            <div key={idx} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center" }}>
              <span style={{ fontSize: 9.5, color: "#00e5ff", marginBottom: 2 }}>{cnt || ""}</span>
              <div
                style={{
                  width: "100%",
                  height: `${Math.max((cnt / max) * 64, cnt ? 6 : 2)}px`,
                  borderRadius: "4px 4px 0 0",
                  background: cnt === max && cnt > 0 ? "#00e5ff" : "#3b82f6",
                }}
              />
              <span style={{ fontSize: 9, color: "#64748b", marginTop: 2 }}>{idx * 2}h</span>
            </div>
          ))}
        </div>
      );
    }

    case "TAT_EFFICIENCY":
    case "SLA_COMPLIANCE": {
      const withTat = cases.filter((c) => c.totalTatMinutes != null && c.totalTatMinutes >= 0);
      const norm = withTat.filter((c) => !c.isUrgent && c.slaLimitMinutes > 60);
      const stat = withTat.filter((c) => c.isUrgent || c.slaLimitMinutes <= 60);
      const normOk = norm.filter((c) => (c.totalTatMinutes || 0) <= 120).length;
      const statOk = stat.filter((c) => (c.totalTatMinutes || 0) <= 60).length;
      const avg = withTat.length ? Math.round(withTat.reduce((s, c) => s + (c.totalTatMinutes || 0), 0) / withTat.length) : 0;

      const rows =
        type === "TAT_EFFICIENCY"
          ? [
              { label: "< 30 mins", val: withTat.filter((c) => (c.totalTatMinutes || 0) < 30).length, color: "#10B981" },
              { label: "30 - 60m (STAT SLA)", val: withTat.filter((c) => (c.totalTatMinutes || 0) >= 30 && (c.totalTatMinutes || 0) <= 60).length, color: "#3B82F6" },
              { label: "60 - 120m (2h SLA)", val: withTat.filter((c) => (c.totalTatMinutes || 0) > 60 && (c.totalTatMinutes || 0) <= 120).length, color: "#F59E0B" },
              { label: "> 2h Breach", val: withTat.filter((c) => (c.totalTatMinutes || 0) > 120).length, color: "#EF4444" },
            ]
          : [
              { label: `Normal ≤2h (${normOk}/${norm.length})`, val: norm.length ? Math.round((normOk * 100) / norm.length) : 100, suffix: "%", color: "#10B981" },
              { label: `STAT ≤1h (${statOk}/${stat.length})`, val: stat.length ? Math.round((statOk * 100) / stat.length) : 100, suffix: "%", color: "#FF1744" },
            ];

      const maxV = type === "SLA_COMPLIANCE" ? 100 : Math.max(...rows.map((r) => r.val), 1);
      return (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
            Measured: {withTat.length} • Avg TAT: <strong style={{ color: "#10B981" }}>{avg}m</strong>
          </div>
          {rows.map((r) => (
            <div key={r.label}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 3 }}>
                <span>{r.label}</span>
                <strong style={{ color: r.color }}>{r.val}{"suffix" in r ? r.suffix : ""}</strong>
              </div>
              <div style={{ height: 7, background: "#1e293b", borderRadius: 4 }}>
                <div style={{ height: "100%", width: `${(r.val / maxV) * 100}%`, background: r.color, borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>
      );
    }

    case "MODALITY_WORKLOAD":
    case "CENTER_WORKLOAD":
    case "DOCTOR_WORKLOAD":
    case "REFERRING_DOCTORS":
    case "SERIES_SLICE_VOLUME": {
      const counts: Record<string, number> = {};
      cases.forEach((c) => {
        if (type === "MODALITY_WORKLOAD") counts[c.modality] = (counts[c.modality] || 0) + 1;
        else if (type === "SERIES_SLICE_VOLUME") counts[c.modality] = (counts[c.modality] || 0) + c.numberOfInstances;
        else if (type === "CENTER_WORKLOAD") counts[c.institutionName] = (counts[c.institutionName] || 0) + 1;
        else if (type === "REFERRING_DOCTORS") {
          const k = c.referringDoctor || "Direct / Self";
          counts[k] = (counts[k] || 0) + 1;
        } else {
          const docs = c.assignedDoctors.length ? c.assignedDoctors : [c.doctorName || "Unassigned"];
          docs.forEach((d) => (counts[d] = (counts[d] || 0) + 1));
        }
      });
      const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
      const maxVal = Math.max(...entries.map((e) => e[1]), 1);
      const col = type === "REFERRING_DOCTORS" ? "#a855f7" : type === "DOCTOR_WORKLOAD" ? "#10b981" : "#38bdf8";

      return entries.length === 0 ? (
        <div style={{ fontSize: 12, color: "#64748b" }}>No data in selected window</div>
      ) : (
        <div style={{ display: "grid", gap: 7 }}>
          {entries.map(([k, v]) => (
            <div key={k}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 2 }}>
                <span>{k}</span>
                <strong style={{ color: col }}>{v}{type === "SERIES_SLICE_VOLUME" ? " imgs" : ""}</strong>
              </div>
              <div style={{ height: 6, background: "#1e293b", borderRadius: 4 }}>
                <div style={{ height: "100%", width: `${(v / maxVal) * 100}%`, background: col, borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>
      );
    }

    case "URGENCY_MODALITY": {
      const mods = Array.from(new Set(cases.map((c) => c.modality)));
      const max = Math.max(...mods.map((m) => cases.filter((c) => c.modality === m).length), 1);
      return (
        <div style={{ display: "grid", gap: 7 }}>
          {mods.map((m) => {
            const list = cases.filter((c) => c.modality === m);
            const stat = list.filter((c) => c.isUrgent || c.status === "CRITICAL").length;
            const rout = list.length - stat;
            return (
              <div key={m}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 2 }}>
                  <strong>{m}</strong>
                  <span style={{ color: "#94a3b8" }}>{stat} STAT • {rout} Routine</span>
                </div>
                <div style={{ display: "flex", height: 7, background: "#1e293b", borderRadius: 4, overflow: "hidden" }}>
                  <div style={{ width: `${(stat / max) * 100}%`, background: "#FF1744" }} />
                  <div style={{ width: `${(rout / max) * 100}%`, background: "#3B82F6" }} />
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    case "WEEKDAY_TREND": {
      const days: Record<string, { tot: number; done: number }> = {};
      cases.forEach((c) => {
        const d = new Date(c.receivedAtTimestamp).toLocaleDateString([], { day: "2-digit", month: "2-digit" });
        if (!days[d]) days[d] = { tot: 0, done: 0 };
        days[d].tot++;
        if (c.status === "COMPLETED" || c.status === "REVIEWED") days[d].done++;
      });
      const list = Object.entries(days).slice(-7);
      const max = Math.max(...list.map(([, v]) => v.tot), 1);
      return (
        <div style={{ display: "grid", gap: 7 }}>
          {list.map(([d, v]) => (
            <div key={d}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 2 }}>
                <span>{d}</span>
                <span style={{ color: "#94a3b8" }}>Total {v.tot} • Done {v.done}</span>
              </div>
              <div style={{ position: "relative", height: 7, background: "#1e293b", borderRadius: 4, overflow: "hidden" }}>
                <div style={{ position: "absolute", inset: 0, width: `${(v.tot / max) * 100}%`, background: "rgba(59,130,246,0.55)" }} />
                <div style={{ position: "absolute", inset: 0, width: `${(v.done / max) * 100}%`, background: "#00E676" }} />
              </div>
            </div>
          ))}
        </div>
      );
    }
  }
}
