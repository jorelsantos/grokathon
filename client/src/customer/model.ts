import { ADDRESS_CONFIRM_HINT, checkAddress } from "../../../domain/address.ts";
import { defaultServiceDate, isServiceDate } from "../../../domain/dates.ts";
import { notedTierAbove, parseGuestTier, parseHomeSize, parseNote, reviewFor } from "../../../domain/intake.ts";
import { formatHours, formatPrice } from "../../../domain/money.ts";
import { addOnRate, priceQuote } from "../../../domain/rateCard.ts";
import {
  ADD_ON_IDS,
  CANCEL_POLICY,
  TRASH_TO_CURB,
  addOnLabel,
  assertNever,
  homeLabel,
  reviewReasonText,
  type AddOnId,
  type GuestTier,
  type HomeSize,
  type IntakeCheck,
} from "../../../domain/types.ts";

export type PhotoName = { name: string; contentType: string | null };

export type AddOnMode = "auto" | "on" | "off";
export type AddOnModes = Record<AddOnId, AddOnMode>;

export const ARRIVALS = [
  { id: "9", label: "9:00–9:30 AM", preferred: "9:00 AM" },
  { id: "10", label: "10:00–10:30 AM", preferred: "10:00 AM" },
  { id: "11", label: "11:00–11:30 AM", preferred: "11:00 AM" },
  { id: "12", label: "12:00–12:30 PM", preferred: "12:00 PM" },
  { id: "1", label: "1:00–1:30 PM", preferred: "1:00 PM" },
] as const;

export type ArrivalId = (typeof ARRIVALS)[number]["id"];

export type InquiryDraft = {
  note: string;
  address: string;
  addressConfirmed: boolean;
  homeSize: HomeSize | null;
  guestTier: GuestTier | null;
  arrivalId: ArrivalId | null;
  serviceDate: string;
  modes: AddOnModes;
  photos: PhotoName[];
};

export type InquiryWire = {
  note: string;
  homeSize: HomeSize;
  guestTier: GuestTier;
  addOns: AddOnId[];
  photos: PhotoName[];
  hasPhotos: boolean;
  address: string;
  preferredWindow: string;
  serviceDate: string;
};

export type CustomerStatus = "quoted" | "needs_review" | "confirmed" | "dispatched" | "on_the_way" | "done" | "held";

export type CustomerJob = {
  id: string;
  status: CustomerStatus;
  address: string;
  note: string;
  homeSize: HomeSize;
  guestTier: GuestTier;
  requestedGuestTier: GuestTier;
  guestCount: number | null;
  guestPhrase: string | null;
  intakeCheck: IntakeCheck;
  addOnIds: AddOnId[];
  photos: PhotoName[];
  quote: {
    totalCents: number;
    cleanerCount: number;
    durationMinutes: number;
    lines: { label: string; amount: string }[];
  };
  bumpMessage: string | null;
  reviewMessages: string[];
  cancelPolicy: string;
  arrivalWindow: string;
  whenLabel: string;
  serviceDate: string;
  serviceDateLabel: string;
  crewNote: string;
  crew: { name: string; lead: boolean; phone: string | null }[];
  updates: { label: string; text: string }[];
  dispatchPhone: string;
};

export type PriceView = {
  totalCents: number;
  lines: { label: string; amount: string }[];
  cleanerCount: number;
  durationMinutes: number;
};

export type QuotePhase = "continue" | "confirm";

export const FRAT_DEMO_LABEL = "Demo: 90-guest frat house";
export const APARTMENT_DEMO_LABEL = "Demo: 15-guest apartment";

export const FRAT_NOTE =
  "House party for about 90 guests at the Hill Street frat. The kitchen is full of dishes, and there is broken glass by the patio.";

export const APARTMENT_NOTE = "Dinner for 15 guests in a one-bedroom on Oakland. Please do the dishes.";

export const SAMPLE_NOTE = FRAT_NOTE;

export const INCLUDED_LINE = `${TRASH_TO_CURB} is included.`;

const DRAFT_KEY = "spiffy-inquiry-draft";
const PRICE_REVIEW = reviewReasonText("price_over_400");
const PAUSE_REVIEW = reviewReasonText("pause_hazard");
const TIMEOUT_REVIEW = reviewReasonText("intake_timeout");

export type GuestTierHint = {
  tier: GuestTier;
  message: string;
  action: string;
};

export function guestMention(phrase: string | null, count: number): string {
  if (phrase && /^(about|around|roughly|approximately)\b/i.test(phrase)) return `~${count}`;
  return String(count);
}

export function guestTierHint(note: string, selected: GuestTier | null): GuestTierHint | null {
  if (!selected) return null;
  const parsed = parseNote(note);
  const tier = notedTierAbove(selected, parsed.guestCount);
  if (!tier || parsed.guestCount === null) return null;
  const mention = guestMention(parsed.guestPhrase, parsed.guestCount);
  return {
    tier,
    message: `Your note mentions ${mention} guests, which quotes at the ${guestLabel(tier)} tier.`,
    action: `Switch to ${guestLabel(tier)}`,
  };
}

export function tierBumpLine(
  job: Pick<CustomerJob, "requestedGuestTier" | "guestTier" | "guestCount" | "guestPhrase">,
): string | null {
  if (job.guestCount === null || job.requestedGuestTier === job.guestTier) return null;
  const mention = guestMention(job.guestPhrase, job.guestCount);
  return `Selected: ${guestLabel(job.requestedGuestTier)} · Note mentions ${mention} · Quoted: ${guestLabel(job.guestTier)} tier`;
}

export function intakeStatusLine(check: IntakeCheck): string | null {
  switch (check) {
    case "waiting":
      return "Grok Bot is checking your note…";
    case "checked":
      return "Checked by Grok Bot";
    case "local":
    case "demo":
      return null;
    default:
      return assertNever(check);
  }
}

export function guestLabel(tier: GuestTier): string {
  switch (tier) {
    case "<25":
      return "Under 25";
    case "25-60":
      return "25–60";
    case "60+":
      return "60+";
    default:
      return assertNever(tier);
  }
}

export function emptyModes(): AddOnModes {
  return { dishes_kitchen: "auto", inside_fridge: "auto" };
}

export function emptyDraft(): InquiryDraft {
  return {
    note: "",
    address: "",
    addressConfirmed: false,
    homeSize: null,
    guestTier: null,
    arrivalId: null,
    serviceDate: defaultServiceDate(new Date()),
    modes: emptyModes(),
    photos: [],
  };
}

export function fratDemo(): InquiryDraft {
  return {
    note: FRAT_NOTE,
    address: "814 Hill St",
    addressConfirmed: true,
    homeSize: "large_frat",
    guestTier: "60+",
    arrivalId: "10",
    serviceDate: defaultServiceDate(new Date()),
    modes: emptyModes(),
    photos: [],
  };
}

export function apartmentDemo(): InquiryDraft {
  return {
    note: APARTMENT_NOTE,
    address: "712 Oakland Ave",
    addressConfirmed: true,
    homeSize: "apartment",
    guestTier: "<25",
    arrivalId: "11",
    serviceDate: defaultServiceDate(new Date()),
    modes: emptyModes(),
    photos: [],
  };
}

export function selectedAddOns(note: string, modes: AddOnModes): AddOnId[] {
  const suggested = new Set(parseNote(note).suggestedAddOns);
  return ADD_ON_IDS.filter((id) => {
    const mode = modes[id];
    switch (mode) {
      case "on":
        return true;
      case "off":
        return false;
      case "auto":
        return suggested.has(id);
      default:
        return assertNever(mode);
    }
  });
}

export function mentionedAddOns(note: string): AddOnId[] {
  return parseNote(note).suggestedAddOns;
}

export function toggleMode(note: string, modes: AddOnModes, id: AddOnId): AddOnModes {
  const selected = selectedAddOns(note, modes).includes(id);
  return { ...modes, [id]: selected ? "off" : "on" };
}

export function orderedAddOns(ids: readonly AddOnId[]): AddOnId[] {
  return ADD_ON_IDS.filter((id) => ids.includes(id));
}

export function sameAddOns(left: readonly AddOnId[], right: readonly AddOnId[]): boolean {
  const a = orderedAddOns(left);
  const b = orderedAddOns(right);
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function addOnSummary(ids: readonly AddOnId[]): string {
  if (ids.length === 0) return "Optional";
  const cents = ids.reduce((sum, id) => sum + addOnRate(id).priceCents, 0);
  const count = ids.length === 1 ? "1 selected" : `${ids.length} selected`;
  return `${count} · +$${formatPrice(cents)}`;
}

export function addOnDetail(id: AddOnId): { label: string; price: string; minutes: number } {
  const rate = addOnRate(id);
  return { label: addOnLabel(id), price: formatPrice(rate.priceCents), minutes: rate.extraMinutes };
}

export function inquiryGap(draft: InquiryDraft): string | null {
  if (!draft.note.trim()) return "Describe the place and the party.";
  if (!draft.homeSize) return "Choose a home size.";
  if (!draft.guestTier) return "Choose a guest count.";
  const address = checkAddress(draft.address);
  if (!address.ready) return address.hint;
  if (!draft.addressConfirmed) return ADDRESS_CONFIRM_HINT;
  if (!isServiceDate(draft.serviceDate)) return "Choose a service date.";
  if (!draft.arrivalId) return "Choose an arrival time.";
  return null;
}

export function toWire(draft: InquiryDraft): InquiryWire | null {
  if (inquiryGap(draft) || !draft.homeSize || !draft.guestTier || !draft.arrivalId) return null;
  const arrival = ARRIVALS.find((item) => item.id === draft.arrivalId);
  const address = checkAddress(draft.address);
  if (!arrival || !address.ready) return null;
  const photos = draft.photos.map((photo) => ({ ...photo }));
  return {
    note: draft.note.trim(),
    homeSize: draft.homeSize,
    guestTier: draft.guestTier,
    addOns: selectedAddOns(draft.note, draft.modes),
    photos,
    hasPhotos: photos.length > 0,
    address: address.serviceAddress,
    preferredWindow: arrival.preferred,
    serviceDate: draft.serviceDate,
  };
}

export function appendPhotos(current: readonly PhotoName[], incoming: readonly { name: string; type: string }[]): PhotoName[] {
  const next = current.map((photo) => ({ ...photo }));
  for (const file of incoming) {
    if (next.length >= 8) break;
    const name = file.name.trim().slice(0, 80);
    if (!name || name.startsWith("data:") || name.toLowerCase().includes("base64")) continue;
    const contentType = file.type.trim().slice(0, 80);
    next.push({ name, contentType: contentType || null });
  }
  return next;
}

export function matchArrival(text: string): ArrivalId | null {
  for (const arrival of ARRIVALS) {
    if (text.includes(arrival.label) || text.includes(arrival.preferred)) return arrival.id;
  }
  const start = text.match(/(\d{1,2}:\d{2})/);
  const suffix = text.match(/\b(AM|PM)\b/i);
  const clock = start?.[1];
  const daypart = suffix?.[1];
  if (!clock || !daypart) return null;
  const label = `${clock} ${daypart.toUpperCase()}`;
  return ARRIVALS.find((item) => item.label === label)?.id ?? null;
}

export function preferredWindowFromJob(job: Pick<CustomerJob, "whenLabel" | "arrivalWindow">): string {
  const id = matchArrival(job.whenLabel) ?? matchArrival(job.arrivalWindow);
  const arrival = ARRIVALS.find((item) => item.id === id);
  return arrival?.preferred ?? job.whenLabel;
}

export function draftFromJob(job: CustomerJob, addOnIds: readonly AddOnId[]): InquiryDraft {
  const selected = new Set(orderedAddOns(addOnIds));
  const modes = emptyModes();
  for (const id of ADD_ON_IDS) modes[id] = selected.has(id) ? "on" : "off";
  return {
    note: job.note,
    address: job.address,
    addressConfirmed: checkAddress(job.address).ready,
    homeSize: job.homeSize,
    guestTier: job.requestedGuestTier,
    arrivalId: matchArrival(job.whenLabel) ?? matchArrival(job.arrivalWindow),
    serviceDate: job.serviceDate,
    modes,
    photos: job.photos.map((photo) => ({ ...photo })),
  };
}

export function inquiryFromJob(job: CustomerJob, addOnIds: readonly AddOnId[]): InquiryWire {
  return {
    note: job.note,
    homeSize: job.homeSize,
    guestTier: job.requestedGuestTier,
    addOns: orderedAddOns(addOnIds),
    photos: job.photos.map((photo) => ({ ...photo })),
    hasPhotos: job.photos.length > 0,
    address: job.address,
    preferredWindow: preferredWindowFromJob(job),
    serviceDate: job.serviceDate,
  };
}

export function whenLine(input: Pick<CustomerJob, "serviceDateLabel" | "arrivalWindow" | "whenLabel">): string {
  if (input.whenLabel.includes("·")) return input.whenLabel;
  const start = /^(\d{1,2}:\d{2})/.exec(input.arrivalWindow);
  const suffix = /\b(AM|PM)\b/.exec(input.arrivalWindow);
  const clock = start?.[1];
  const daypart = suffix?.[1];
  if (input.serviceDateLabel && clock && daypart) return `${input.serviceDateLabel} · ${clock} ${daypart}`;
  return input.whenLabel || input.serviceDateLabel;
}

export function homeGuestLine(homeSize: HomeSize, tier: GuestTier): string {
  return `${homeLabel(homeSize)} · ${guestLabel(tier)} guests`;
}

export function crewLine(count: number, minutes: number): string {
  const people = count === 1 ? "1 cleaner" : `${count} cleaners`;
  const hours = formatHours(minutes);
  const unit = hours === "1" ? "hour" : "hours";
  return `${people} · about ${hours} ${unit}`;
}

export function baseLineLabel(homeSize: HomeSize, tier: GuestTier): string {
  return `${homeLabel(homeSize)}, ${guestLabel(tier)} guests`;
}

export function displayQuote(job: CustomerJob, addOnIds: readonly AddOnId[]): PriceView {
  const selected = orderedAddOns(addOnIds);
  const priced = priceQuoteFor(job.homeSize, job.guestTier, selected);
  if (sameAddOns(selected, job.addOnIds) && priced.totalCents !== job.quote.totalCents) {
    return {
      totalCents: job.quote.totalCents,
      lines: job.quote.lines,
      cleanerCount: job.quote.cleanerCount,
      durationMinutes: job.quote.durationMinutes,
    };
  }
  return priced;
}

function priceQuoteFor(homeSize: HomeSize, tier: GuestTier, addOnIds: readonly AddOnId[]): PriceView {
  const priced = priceQuote(homeSize, tier, addOnIds);
  return {
    totalCents: priced.totalCents,
    lines: priced.lines.map((line, index) => ({
      label: index === 0 ? baseLineLabel(homeSize, tier) : line.label,
      amount: formatPrice(line.amountCents),
    })),
    cleanerCount: priced.cleanerCount,
    durationMinutes: priced.durationMinutes,
  };
}

export function rollCents(from: number, to: number, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  const eased = 1 - (1 - p) ** 4;
  const dollars = from / 100 + ((to - from) / 100) * eased;
  return Math.round(dollars) * 100;
}

export function nextQuotePhase(phase: QuotePhase, event: "continue" | "back" | "edit-addons"): QuotePhase {
  switch (event) {
    case "continue":
      return phase === "continue" ? "confirm" : phase;
    case "back":
    case "edit-addons":
      return "continue";
    default:
      return assertNever(event);
  }
}

export function safetyLine(crewNote: string): string | null {
  const text = crewNote.trim();
  if (!text) return null;
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export function noticeLines(job: Pick<CustomerJob, "bumpMessage" | "reviewMessages" | "homeSize" | "crewNote">, totalCents: number): string[] {
  const lines: string[] = [];
  if (job.bumpMessage) lines.push(job.bumpMessage);
  for (const message of job.reviewMessages) {
    if (message === PRICE_REVIEW || lines.includes(message)) continue;
    lines.push(message);
  }
  const review = reviewFor({
    homeSize: job.homeSize,
    totalCents,
    pause: job.reviewMessages.includes(PAUSE_REVIEW),
    intakeFailed: job.reviewMessages.includes(TIMEOUT_REVIEW),
  });
  if (review.required && review.reasons.includes("price_over_400") && !lines.includes(PRICE_REVIEW)) lines.push(PRICE_REVIEW);
  const safety = safetyLine(job.crewNote);
  if (safety && !lines.includes(safety)) lines.push(safety);
  return lines;
}

export const TRACK_STEPS = ["Confirmed", "Dispatched", "On the way", "Done"] as const;

export function trackStep(status: CustomerStatus): number {
  switch (status) {
    case "quoted":
    case "needs_review":
    case "held":
      return -1;
    case "confirmed":
      return 0;
    case "dispatched":
      return 1;
    case "on_the_way":
      return 2;
    case "done":
      return 3;
    default:
      return assertNever(status);
  }
}

export function trackTitle(job: Pick<CustomerJob, "status" | "serviceDateLabel" | "arrivalWindow">): {
  primary: string;
  secondary: string | null;
} {
  switch (job.status) {
    case "needs_review":
      return { primary: "Waiting for review", secondary: null };
    case "held":
      return { primary: "On hold", secondary: null };
    case "quoted":
      return { primary: "Your quote is saved.", secondary: null };
    case "confirmed":
    case "dispatched": {
      const day = job.serviceDateLabel.split(",")[0]?.trim() || "Sunday";
      return { primary: `Arriving ${day},`, secondary: job.arrivalWindow };
    }
    case "on_the_way":
      return { primary: "On the way,", secondary: job.arrivalWindow };
    case "done":
      return { primary: "Done", secondary: "Cleanup complete." };
    default:
      return assertNever(job.status);
  }
}

export function trackHeadline(job: Pick<CustomerJob, "status" | "serviceDateLabel" | "arrivalWindow">): string {
  const title = trackTitle(job);
  return title.secondary ? `${title.primary} ${title.secondary}` : title.primary;
}

export function companionLine(crew: readonly { name: string; lead: boolean }[]): string | null {
  const names = crew.filter((person) => !person.lead).map((person) => person.name);
  if (names.length === 0) return null;
  if (names.length === 1) return `With ${names[0]}`;
  const last = names[names.length - 1];
  if (!last) return null;
  return `With ${names.slice(0, -1).join(", ")} & ${last}`;
}

export function leadContact(
  crew: readonly { name: string; lead: boolean; phone: string | null }[],
): { name: string; phone: string | null } | null {
  const lead = crew.find((person) => person.lead);
  if (!lead) return null;
  return { name: lead.name, phone: lead.phone };
}

export function dialHref(phone: string, mode: "tel" | "sms"): string {
  const digits = phone.replace(/\D/g, "");
  const national = digits.length === 10 ? `1${digits}` : digits;
  return `${mode}:+${national}`;
}

export function bookingFacts(
  job: Pick<CustomerJob, "address" | "homeSize" | "guestTier" | "quote" | "addOnIds" | "crewNote" | "arrivalWindow">,
  options?: { includeArrival?: boolean },
): { label: string; value: string }[] {
  const facts = [
    { label: "Address", value: job.address.trim() || "Ann Arbor" },
    { label: "Home", value: homeGuestLine(job.homeSize, job.guestTier) },
  ];
  if (options?.includeArrival && job.arrivalWindow) facts.push({ label: "Arrival", value: job.arrivalWindow });
  facts.push({ label: "Price", value: `$${formatPrice(job.quote.totalCents)} flat` });
  if (job.addOnIds.length > 0) {
    facts.push({
      label: job.addOnIds.length > 1 ? "Add-ons" : "Add-on",
      value: job.addOnIds.map((id) => addOnLabel(id)).join(", "),
    });
  }
  const note = job.crewNote.trim();
  if (note) facts.push({ label: "Crew note", value: note });
  return facts;
}

export function spokenReviewNote(note: string): string {
  return note.replaceAll("25-60", "25–60").replaceAll("<25", "under 25");
}

export function rememberDraft(draft: InquiryDraft): void {
  const storage = session();
  if (!storage) return;
  storage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export function forgetDraft(): void {
  session()?.removeItem(DRAFT_KEY);
}

export function recallDraft(): InquiryDraft | null {
  const storage = session();
  const raw = storage?.getItem(DRAFT_KEY);
  if (!raw) return null;
  try {
    return parseDraft(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function policyText(job: Pick<CustomerJob, "cancelPolicy">): string {
  return job.cancelPolicy.trim() || CANCEL_POLICY;
}

function session(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function parseArrivalId(value: unknown): ArrivalId | null {
  switch (value) {
    case "9":
    case "10":
    case "11":
    case "12":
    case "1":
      return value;
    default:
      return null;
  }
}

function parseMode(value: unknown): AddOnMode | null {
  switch (value) {
    case "auto":
    case "on":
    case "off":
      return value;
    default:
      return null;
  }
}

function parseDraft(value: unknown): InquiryDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.note !== "string" || raw.note.length > 2000) return null;
  if (typeof raw.address !== "string" || raw.address.length > 200) return null;
  const addressConfirmed = raw.addressConfirmed === true;
  const homeSize = raw.homeSize === null ? null : parseHomeSize(raw.homeSize);
  if (raw.homeSize !== null && !homeSize) return null;
  const guestTier = raw.guestTier === null ? null : parseGuestTier(raw.guestTier);
  if (raw.guestTier !== null && !guestTier) return null;
  const arrivalId = raw.arrivalId === null ? null : parseArrivalId(raw.arrivalId);
  if (raw.arrivalId !== null && !arrivalId) return null;
  const serviceDate =
    typeof raw.serviceDate === "string" && isServiceDate(raw.serviceDate) ? raw.serviceDate : defaultServiceDate(new Date());
  if (!raw.modes || typeof raw.modes !== "object" || Array.isArray(raw.modes)) return null;
  const modeRecord = raw.modes as Record<string, unknown>;
  const modes = emptyModes();
  for (const id of ADD_ON_IDS) {
    const mode = parseMode(modeRecord[id]);
    if (!mode) return null;
    modes[id] = mode;
  }
  if (!Array.isArray(raw.photos) || raw.photos.length > 8) return null;
  const photos: PhotoName[] = [];
  for (const item of raw.photos) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const photo = item as Record<string, unknown>;
    if (typeof photo.name !== "string" || photo.name.length === 0 || photo.name.length > 80) return null;
    if (photo.contentType !== null && (typeof photo.contentType !== "string" || photo.contentType.length > 80)) return null;
    photos.push({ name: photo.name, contentType: photo.contentType });
  }
  return {
    note: raw.note,
    address: raw.address,
    addressConfirmed,
    homeSize,
    guestTier,
    arrivalId,
    serviceDate,
    modes,
    photos,
  };
}
