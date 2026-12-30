export type CaseStatus =
  | "INCOMING"
  | "UNASSIGNED"
  | "PENDING"
  | "QUERY"
  | "PRELIMINARY"
  | "COMPLETED"
  | "REVIEWED"
  | "CRITICAL"
  | "REMOVED";

export interface StatusMeta {
  key: CaseStatus;
  label: string;
  color: string;
}

export const ALL_STATUS_META: StatusMeta[] = [
  { key: "INCOMING", label: "Incoming", color: "#00B0FF" },
  { key: "UNASSIGNED", label: "Unassigned", color: "#A855F7" },
  { key: "PENDING", label: "Pending", color: "#FF9100" },
  { key: "QUERY", label: "Query", color: "#FFD600" },
  { key: "PRELIMINARY", label: "Preliminary", color: "#2979FF" },
  { key: "COMPLETED", label: "Completed", color: "#00E676" },
  { key: "REVIEWED", label: "Reviewed", color: "#00BFA5" },
  { key: "CRITICAL", label: "STAT", color: "#FF1744" },
  { key: "REMOVED", label: "Removed", color: "#78909C" },
];

export const STATUS_COLOR_MAP: Record<CaseStatus, string> = ALL_STATUS_META.reduce(
  (acc, item) => ({ ...acc, [item.key]: item.color }),
  {} as Record<CaseStatus, string>
);

export const STATUS_LABEL_MAP: Record<CaseStatus, string> = ALL_STATUS_META.reduce(
  (acc, item) => ({ ...acc, [item.key]: item.label }),
  {} as Record<CaseStatus, string>
);

export interface PacsCase {
  studyInstanceUID: string;
  caseId: string;
  patientId: string;
  patientName: string;
  modality: string;
  studyDescription: string;
  accessionNumber: string;
  numberOfInstances: number;
  numberOfSeries: number;
  status: CaseStatus;
  institutionName: string;
  doctorName: string;
  assignedDoctors: string[];
  releasedDoctorName: string;
  referringDoctor: string;
  reportS3Key: string;
  isUrgent: boolean;
  totalTatMinutes: number | null;
  slaLimitMinutes: number;
  receivedAtTimestamp: number;
  lastUpdatedAtTimestamp: number;
  studyDate: string;
  scanDate?: string;
  patientAgeSex?: string;
  preliminaryDate: string;
  completedDate: string;
}

export interface CaseAlertEvent {
  id: string;
  type: "NEW" | "STATUS_CHANGE";
  pacsCase: PacsCase;
  oldStatus?: CaseStatus;
  newStatus: CaseStatus;
  timestamp: number;
}

export type DateFilterKey =
  | "TODAY"
  | "YESTERDAY"
  | "3_DAYS"
  | "7_DAYS"
  | "THIS_MONTH"
  | "LAST_MONTH"
  | "CUSTOM";

export interface DashboardCardConfig {
  id: string;
  title: string;
  type:
    | "EXECUTIVE_OVERVIEW"
    | "STATUS_GRID"
    | "STATUS_DONUT"
    | "HOURLY_INFLOW"
    | "TAT_EFFICIENCY"
    | "SLA_COMPLIANCE"
    | "MODALITY_WORKLOAD"
    | "URGENCY_MODALITY"
    | "CENTER_WORKLOAD"
    | "DOCTOR_WORKLOAD"
    | "REFERRING_DOCTORS"
    | "SERIES_SLICE_VOLUME"
    | "WEEKDAY_TREND";
  isVisible: boolean;
  isPaused: boolean;
  width: "FULL" | "HALF";
}

export interface AppSettings {
  workerUrl: string;
  pollingSeconds: number;
  soundEnabled: boolean;
  browserNotifEnabled: boolean;
  inAppPopupEnabled: boolean;
  compactWorklist: boolean;
  liveDashboardAutoRefresh: boolean;
  notifyStatuses: CaseStatus[];
  dashboardCards: DashboardCardConfig[];
}
