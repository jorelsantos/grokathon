export const ANCHOR_SERVICE_DATE = "2026-12-06";
export const SERVICE_DATE_COUNT = 14;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isServiceDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function addIsoDays(iso: string, days: number): string {
  const match = DATE_RE.exec(iso);
  if (!match) return iso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isoDateInDetroit(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Detroit",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) return ANCHOR_SERVICE_DATE;
  return `${year}-${month}-${day}`;
}

export function serviceDatesFrom(now: Date, count = SERVICE_DATE_COUNT): string[] {
  const start = isoDateInDetroit(now);
  return Array.from({ length: count }, (_, index) => addIsoDays(start, index));
}

export function serviceDateChoices(selected: string, now: Date): string[] {
  const upcoming = serviceDatesFrom(now);
  if (!isServiceDate(selected) || upcoming.includes(selected)) return upcoming;
  return [...upcoming, selected];
}

export function defaultServiceDate(now: Date): string {
  const dates = serviceDatesFrom(now);
  if (dates.includes(ANCHOR_SERVICE_DATE)) return ANCHOR_SERVICE_DATE;
  return dates[0] ?? ANCHOR_SERVICE_DATE;
}

export function dateLabel(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function shortDateLabel(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}
