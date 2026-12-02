import {
  ROSTER_IDS,
  isRosterId,
  type AddOnId,
  type DispatchPlan,
  type HazardId,
  type RosterId,
} from "./types.ts";

export function arrivalWindowFromPreferred(preferred: string, fallback = "10:00\u201310:30 AM"): string {
  const match = [...preferred.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)/gi)][0];
  if (!match) return fallback;
  const hourRaw = Number(match[1]);
  const minuteRaw = match[2] === undefined ? 0 : Number(match[2]);
  const suffix = match[3]?.toLowerCase().replace(/\./g, "") ?? "";
  if (!Number.isInteger(hourRaw) || hourRaw < 1 || hourRaw > 12) return fallback;
  if (!Number.isInteger(minuteRaw) || minuteRaw < 0 || minuteRaw > 59) return fallback;
  let hours24 = hourRaw % 12;
  if (suffix === "pm") hours24 += 12;
  const start = hours24 * 60 + minuteRaw;
  const end = start + 30;
  return formatWindow(start, end);
}

function formatClock(totalMinutes: number): { text: string; suffix: "AM" | "PM" } {
  const normalized = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const suffix = normalized >= 12 * 60 ? "PM" : "AM";
  let hours = Math.floor(normalized / 60) % 12;
  if (hours === 0) hours = 12;
  const minutes = normalized % 60;
  return { text: `${hours}:${minutes.toString().padStart(2, "0")}`, suffix };
}

function formatWindow(start: number, end: number): string {
  const from = formatClock(start);
  const to = formatClock(end);
  if (from.suffix === to.suffix) return `${from.text}\u2013${to.text} ${to.suffix}`;
  return `${from.text} ${from.suffix}\u2013${to.text} ${to.suffix}`;
}

export function supplyList(headsUp: readonly HazardId[], addOns: readonly AddOnId[]): string[] {
  const items = ["Heavy trash bags", "Gloves", "All-purpose cleaner", "Mop and bucket", "Paper towels"];
  if (headsUp.includes("broken_glass")) items.push("Thick bag for glass");
  if (headsUp.includes("heavy_trash")) items.push("Extra contractor bags");
  if (addOns.includes("dishes_kitchen")) items.push("Dish soap and sponges");
  if (addOns.includes("inside_fridge")) items.push("Fridge-safe cleaner");
  return items;
}

export function routeNote(input: {
  address: string;
  arrivalWindow: string;
  crewNote: string;
  addOns: readonly AddOnId[];
  leadName: string;
  cleanerCount: number;
}): string[] {
  const place = input.address.trim() || "the address on the booking";
  const lines = [
    `Arrive ${input.arrivalWindow} at ${place}.`,
    input.crewNote || "No safety heads-up on the note.",
  ];
  if (input.addOns.length === 0) {
    lines.push("Bag trash and take it to the curb bins. That is included.");
  } else {
    const names = input.addOns.map((id) => (id === "dishes_kitchen" ? "Dishes and kitchen reset" : "Inside fridge"));
    lines.push(`Add-on: ${names.join(" and ")}. Bag trash and take it to the curb bins.`);
  }
  lines.push(`${input.leadName} leads a crew of ${input.cleanerCount}.`);
  return lines;
}

export function dispatchPlanToJson(plan: DispatchPlan): {
  cleaner_ids: RosterId[];
  lead_id: RosterId;
  arrival_window: string;
  supplies: string[];
  route_note: string[];
} {
  return {
    cleaner_ids: plan.cleanerIds,
    lead_id: plan.leadId,
    arrival_window: plan.arrivalWindow,
    supplies: plan.supplies,
    route_note: plan.routeNote,
  };
}

export function parseDispatchPlan(input: unknown): DispatchPlan | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.cleaner_ids) || raw.cleaner_ids.length === 0) return null;
  const cleanerIds: RosterId[] = [];
  for (const id of raw.cleaner_ids) {
    if (typeof id !== "string" || !isRosterId(id) || cleanerIds.includes(id)) return null;
    cleanerIds.push(id);
  }
  if (typeof raw.lead_id !== "string" || !isRosterId(raw.lead_id) || !cleanerIds.includes(raw.lead_id)) return null;
  if (typeof raw.arrival_window !== "string" || raw.arrival_window.trim().length === 0 || raw.arrival_window.length > 40) {
    return null;
  }
  if (!Array.isArray(raw.supplies) || raw.supplies.length === 0 || raw.supplies.length > 12) return null;
  const supplies: string[] = [];
  for (const item of raw.supplies) {
    if (typeof item !== "string" || item.trim().length === 0 || item.length > 80) return null;
    supplies.push(item.trim());
  }
  if (!Array.isArray(raw.route_note) || raw.route_note.length < 3 || raw.route_note.length > 4) return null;
  const note: string[] = [];
  for (const line of raw.route_note) {
    if (typeof line !== "string" || line.trim().length === 0 || line.length > 180) return null;
    note.push(line.trim());
  }
  return {
    cleanerIds,
    leadId: raw.lead_id,
    arrivalWindow: raw.arrival_window.trim(),
    supplies,
    routeNote: note,
  };
}

export function orderCrew(crewIds: readonly RosterId[], leadId: RosterId): RosterId[] {
  const rest = ROSTER_IDS.filter((id) => id !== leadId && crewIds.includes(id));
  return [leadId, ...rest];
}
