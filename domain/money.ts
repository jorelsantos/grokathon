export function crewPayCents(totalCents: number): number {
  return Math.round((totalCents * 60) / 100);
}

export function hourlyCents(perCleanerCents: number, durationMinutes: number): number {
  return Math.round((perCleanerCents * 60) / durationMinutes);
}

export function formatDollars(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}${dollars}.${rem.toString().padStart(2, "0")}`;
}

export function formatPrice(cents: number): string {
  if (cents % 100 === 0) return String(cents / 100);
  return formatDollars(cents);
}

export function formatHours(minutes: number): string {
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return String(hours);
  return (Math.round(hours * 10) / 10).toFixed(1);
}

export function clockLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Detroit",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function shortPlace(address: string): string {
  const street = address.split(",")[0]?.trim() ?? address;
  const withoutNumber = street.replace(/^\d+\s+/, "");
  return withoutNumber || address || "the job";
}
