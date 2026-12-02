import { guestLabel, spokenReviewNote, type CustomerStatus } from "../customer/model.ts";
import { assertNever, type AutomationStatus } from "../../../domain/types.ts";
import { parseGuestTier } from "../../../domain/intake.ts";

export type SundayStatus = "assigned" | "bench" | "off";

export type RosterRow = {
  id: string;
  name: string;
  sunday: SundayStatus;
  shortPlace: string | null;
  pay: { perCleaner: string; hourly: string } | null;
};

export type BoardJob = {
  id: string;
  street: string;
  address: string;
  status: CustomerStatus;
  homeLabel: string;
  guestLabel: string;
  total: string;
  arrivalWindow: string;
  guestReviewNote: string | null;
  crewNote: string;
  reviewMessages: string[];
  supplies: string[];
  routeNote: string[];
  pay: { perCleaner: string; hourly: string; crewPay: string | null };
  crew: { id: string; name: string; lead: boolean }[];
  updates: { label: string; text: string }[];
  automation: { intake: AutomationStatus; dispatch: AutomationStatus };
};

export type ServiceDay = { date: string; label: string };

export type OpsBoardView = {
  serviceDate: string;
  serviceDateLabel: string;
  dates: ServiceDay[];
  needsReview: number;
  roster: RosterRow[];
  jobs: BoardJob[];
};

const BACKFILL = "Arrival window unchanged.";

export function reviewActions(status: CustomerStatus): { approve: boolean; hold: boolean } {
  switch (status) {
    case "needs_review":
      return { approve: true, hold: true };
    case "held":
      return { approve: true, hold: false };
    case "quoted":
    case "confirmed":
    case "dispatched":
    case "on_the_way":
    case "done":
      return { approve: false, hold: false };
    default:
      return assertNever(status);
  }
}

export function progressActions(status: CustomerStatus): { onTheWay: boolean; done: boolean } {
  switch (status) {
    case "dispatched":
      return { onTheWay: true, done: true };
    case "on_the_way":
      return { onTheWay: false, done: true };
    case "quoted":
    case "needs_review":
    case "confirmed":
    case "held":
    case "done":
      return { onTheWay: false, done: false };
    default:
      return assertNever(status);
  }
}

export function showsCrewDetail(status: CustomerStatus): boolean {
  switch (status) {
    case "dispatched":
    case "on_the_way":
    case "done":
      return true;
    case "quoted":
    case "needs_review":
    case "confirmed":
    case "held":
      return false;
    default:
      return assertNever(status);
  }
}

export function crewPayLine(pay: { crewPay: string | null; perCleaner: string }): string | null {
  if (!pay.crewPay) return null;
  return `$${pay.crewPay} crew · $${pay.perCleaner} each`;
}

export function postureLabel(status: CustomerStatus): string | null {
  switch (status) {
    case "quoted":
      return "Quoted";
    case "confirmed":
      return "Confirmed";
    case "needs_review":
    case "held":
    case "dispatched":
      return null;
    case "on_the_way":
      return "On the way";
    case "done":
      return "Done";
    default:
      return assertNever(status);
  }
}

export function sundayLabel(status: SundayStatus): string {
  switch (status) {
    case "assigned":
      return "Assigned";
    case "bench":
      return "Bench";
    case "off":
      return "Off";
    default:
      return assertNever(status);
  }
}

const GROK_CHECKED = "Grok Bot checked the note.";

export function checkedMark(updates: readonly { label: string; text: string }[]): string | null {
  const hit = updates.find((update) => update.text === GROK_CHECKED);
  if (!hit) return null;
  return `Grok checked · ${hit.label}`;
}

export function automationLabel(status: AutomationStatus): string {
  switch (status) {
    case "grok":
      return "Grok Bot";
    case "waiting":
      return "Waiting on Grok Bot";
    case "local_fallback":
      return "Local fallback";
    case "not_wired":
      return "Demo mode";
    default:
      return assertNever(status);
  }
}

export function automationLine(automation: { intake: AutomationStatus; dispatch: AutomationStatus }): string {
  return `Intake: ${automationLabel(automation.intake)} · Dispatch: ${automationLabel(automation.dispatch)}`;
}

export function operatorLog(updates: readonly { label: string; text: string }[]): { label: string; text: string }[] {
  return updates.filter((update) => update.text !== "Booking confirmed.");
}

export function dropTargetId(job: {
  crew: readonly { id: string; lead: boolean }[];
  updates: readonly { text: string }[];
}): string | null {
  if (job.updates.some((update) => update.text.includes(BACKFILL))) return null;
  if (job.crew.length === 0) return null;
  const john = job.crew.find((person) => person.id === "john");
  if (john) return john.id;
  const other = job.crew.find((person) => !person.lead);
  if (other) return other.id;
  return job.crew[0]?.id ?? null;
}

export function parseOpsState(input: unknown): OpsBoardView | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const serviceDate = shortText(raw.serviceDate, 20);
  const serviceDateLabel = shortText(raw.serviceDateLabel, 40);
  const dates = parseDates(raw.dates);
  const needsReview = wholeNumber(raw.needsReview, 0, 100);
  const roster = parseRoster(raw.roster);
  const jobs = parseJobs(raw.jobs);
  if (!serviceDate || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !serviceDateLabel || !dates || needsReview === null || !roster || !jobs) {
    return null;
  }
  return { serviceDate, serviceDateLabel, dates, needsReview, roster, jobs };
}

function parseDates(value: unknown): ServiceDay[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 40) return null;
  const dates: ServiceDay[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const raw = item as Record<string, unknown>;
    const date = shortText(raw.date, 20);
    const label = shortText(raw.label, 40);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !label) return null;
    dates.push({ date, label });
  }
  return dates;
}

function parseRoster(value: unknown): RosterRow[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const roster: RosterRow[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const raw = item as Record<string, unknown>;
    const id = shortText(raw.id, 40);
    const name = shortText(raw.name, 40);
    const sunday = parseSunday(raw.sunday);
    const shortPlace = raw.shortPlace === null ? null : shortText(raw.shortPlace, 80);
    const pay = raw.pay === null ? null : parsePay(raw.pay);
    if (!id || !name || !sunday || (raw.shortPlace !== null && !shortPlace) || (raw.pay !== null && !pay)) return null;
    roster.push({ id, name, sunday, shortPlace, pay });
  }
  return roster;
}

function parseJobs(value: unknown): BoardJob[] | null {
  if (!Array.isArray(value) || value.length > 40) return null;
  const jobs: BoardJob[] = [];
  for (const item of value) {
    const job = parseJob(item);
    if (!job) return null;
    jobs.push(job);
  }
  return jobs;
}

function parseJob(value: unknown): BoardJob | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const id = shortText(raw.id, 80);
  const address = bounded(raw.address, 200);
  const status = parseStatus(raw.status);
  const homeLabel = shortText(raw.homeLabel, 40);
  const tier = parseGuestTier(raw.guestTier);
  const quote = asRecord(raw.quote);
  const total = quote ? money(quote.total) : null;
  const pay = quote ? parsePay(quote) : null;
  const crewPay = !quote || quote.crewPay === undefined ? null : money(quote.crewPay);
  const arrivalWindow = shortText(raw.arrivalWindow, 80);
  const guestReviewNote = raw.guestReviewNote === null ? null : sentence(raw.guestReviewNote);
  const crewNote = raw.crewNote === "" || raw.crewNote === undefined ? "" : sentence(raw.crewNote);
  const reviewMessages = parseSentences(raw.reviewMessages);
  const supplies = parseLines(raw.supplies, 80);
  const routeNote = parseLines(raw.routeNote, 180);
  const crew = parseCrew(raw.crew);
  const updates = parseUpdates(raw.updates);
  const automation = parseAutomation(raw.automation);
  if (
    !id ||
    address === null ||
    !status ||
    !homeLabel ||
    !tier ||
    !total ||
    !pay ||
    !arrivalWindow ||
    (raw.guestReviewNote !== null && !guestReviewNote) ||
    crewNote === null ||
    !reviewMessages ||
    !supplies ||
    !routeNote ||
    (quote?.crewPay !== undefined && !crewPay) ||
    !crew ||
    !updates ||
    !automation
  ) {
    return null;
  }
  return {
    id,
    street: address.split(",")[0]?.trim() || "Ann Arbor",
    address,
    status,
    homeLabel,
    guestLabel: guestLabel(tier),
    total,
    arrivalWindow,
    guestReviewNote: guestReviewNote ? spokenReviewNote(guestReviewNote) : null,
    crewNote,
    reviewMessages,
    supplies,
    routeNote,
    pay: { ...pay, crewPay },
    crew,
    updates,
    automation,
  };
}

function parseAutomation(value: unknown): BoardJob["automation"] | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const intake = parseAutomationStatus(raw.intake);
  const dispatch = parseAutomationStatus(raw.dispatch);
  if (!intake || !dispatch) return null;
  return { intake, dispatch };
}

function parseAutomationStatus(value: unknown): AutomationStatus | null {
  switch (value) {
    case "grok":
    case "waiting":
    case "local_fallback":
    case "not_wired":
      return value;
    default:
      return null;
  }
}

function parseCrew(value: unknown): BoardJob["crew"] | null {
  if (!Array.isArray(value) || value.length > 10) return null;
  const crew: BoardJob["crew"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const raw = item as Record<string, unknown>;
    const id = shortText(raw.id, 40);
    const name = shortText(raw.name, 40);
    if (!id || !name || typeof raw.lead !== "boolean") return null;
    crew.push({ id, name, lead: raw.lead });
  }
  return crew;
}

function parseUpdates(value: unknown): BoardJob["updates"] | null {
  if (!Array.isArray(value) || value.length > 40) return null;
  const updates: BoardJob["updates"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const raw = item as Record<string, unknown>;
    const label = shortText(raw.label, 40);
    const text = sentence(raw.text);
    if (!label || !text) return null;
    updates.push({ label, text });
  }
  return updates;
}

function parseLines(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > 12) return null;
  const lines: string[] = [];
  for (const item of value) {
    const text = shortText(item, max);
    if (!text) return null;
    lines.push(text);
  }
  return lines;
}

function parseSentences(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 8) return null;
  const lines: string[] = [];
  for (const item of value) {
    const text = sentence(item);
    if (!text) return null;
    lines.push(text);
  }
  return lines;
}

function parsePay(value: unknown): { perCleaner: string; hourly: string } | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const perCleaner = money(raw.perCleaner);
  const hourly = money(raw.hourly);
  if (!perCleaner || !hourly) return null;
  return { perCleaner, hourly };
}

function parseSunday(value: unknown): SundayStatus | null {
  switch (value) {
    case "assigned":
    case "bench":
    case "off":
      return value;
    default:
      return null;
  }
}

function parseStatus(value: unknown): CustomerStatus | null {
  switch (value) {
    case "quoted":
    case "needs_review":
    case "confirmed":
    case "dispatched":
    case "on_the_way":
    case "done":
    case "held":
      return value;
    default:
      return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function money(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d+(\.\d{2})?$/.test(value)) return null;
  return value;
}

function sentence(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text.includes(" ") || text.length > 400) return null;
  if (/^[A-Z][A-Z0-9]{0,4}$/.test(text)) return null;
  return text;
}

function shortText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max) return null;
  return text;
}

function bounded(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length > max) return null;
  return value.trim();
}

function wholeNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) return null;
  return value;
}
