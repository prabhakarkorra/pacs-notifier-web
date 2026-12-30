import { DateFilterKey } from "../types";

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function resolveDateRangeStrings(
  key: DateFilterKey,
  customStart: string,
  customEnd: string
): { startDate: string; endDate: string; label: string } {
  const now = new Date();
  const todayStr = formatLocalYmd(now);

  switch (key) {
    case "YESTERDAY": {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const ys = formatLocalYmd(y);
      return { startDate: ys, endDate: ys, label: "Yesterday" };
    }
    case "3_DAYS": {
      const d = new Date(now);
      d.setDate(d.getDate() - 2);
      return { startDate: formatLocalYmd(d), endDate: todayStr, label: "3 Days" };
    }
    case "7_DAYS": {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      return { startDate: formatLocalYmd(d), endDate: todayStr, label: "7 Days" };
    }
    case "THIS_MONTH": {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      return { startDate: formatLocalYmd(first), endDate: todayStr, label: "This Month" };
    }
    case "LAST_MONTH": {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      return { startDate: formatLocalYmd(first), endDate: formatLocalYmd(last), label: "Last Month" };
    }
    case "CUSTOM": {
      const s = customStart || todayStr;
      const e = customEnd || todayStr;
      return { startDate: s, endDate: e, label: `${s.slice(5)} to ${e.slice(5)}` };
    }
    default:
      return { startDate: todayStr, endDate: todayStr, label: "Today" };
  }
}

export function formatShortTime(ts: number): string {
  if (!ts) return "--:--";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatShortDateTime(ts: number): string {
  if (!ts) return "";
  return new Date(ts).toLocaleString([], {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
