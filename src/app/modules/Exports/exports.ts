/**
 * V4 data exports — pure CSV helpers (unit-testable, no I/O).
 * Every dataset the chatbot collects is exportable per shop (clientKey)
 * from admin: leads, conversations/messages, unanswered questions,
 * stock alerts, pending returns and analytics.
 */
export const EXPORT_DATASETS = ["leads", "conversations", "unanswered", "stock-alerts", "returns", "analytics"] as const;
export type ExportDataset = (typeof EXPORT_DATASETS)[number];
export const isExportDataset = (v: string): v is ExportDataset => (EXPORT_DATASETS as readonly string[]).includes(v);

const cellText = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
};
const escapeCell = (v: unknown): string => {
  const s = cellText(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** RFC4180 CSV: header = union of keys in first-seen order across all rows. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const columns: string[] = [];
  for (const row of rows) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  const lines = [columns.map(escapeCell).join(",")];
  for (const row of rows) lines.push(columns.map(c => escapeCell(row[c])).join(","));
  return lines.join("\n");
}
