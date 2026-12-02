import { priceQuote } from "./rateCard.ts";
import {
  ADD_ON_IDS,
  HAZARD_IDS,
  REVIEW_PRICE_CENTS,
  assertNever,
  reviewReasonText,
  type AddOnId,
  type GuestTier,
  type HazardId,
  type HomeSize,
  type IntakeAssessment,
  type Quote,
  type Review,
  type ReviewReason,
} from "./types.ts";

const TIER_RANK: Record<GuestTier, number> = {
  "<25": 0,
  "25-60": 1,
  "60+": 2,
};

export function tierForCount(count: number): GuestTier {
  if (count < 25) return "<25";
  if (count <= 60) return "25-60";
  return "60+";
}

export function parseHomeSize(value: unknown): HomeSize | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/\s+/g, " ");
  switch (key) {
    case "apartment":
    case "apt":
      return "apartment";
    case "house":
      return "house";
    case "large_frat":
    case "large frat":
    case "large / frat":
    case "large/frat":
    case "frat":
      return "large_frat";
    default:
      return null;
  }
}

export function parseGuestTier(value: unknown): GuestTier | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace("–", "-").replace(/\s+/g, "");
  switch (key) {
    case "<25":
    case "under25":
    case "under_25":
    case "lt25":
      return "<25";
    case "25-60":
    case "25to60":
      return "25-60";
    case "60+":
    case "60plus":
    case "over60":
    case "over_60":
    case "60_plus":
      return "60+";
    default:
      return null;
  }
}

export function parseAddOn(value: unknown): AddOnId | null {
  if (typeof value !== "string") return null;
  const key = value
    .trim()
    .toLowerCase()
    .replace(/&/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  switch (key) {
    case "dishes_kitchen":
    case "dishes_kitchen_reset":
    case "dishes":
    case "kitchen":
      return "dishes_kitchen";
    case "inside_fridge":
    case "fridge":
      return "inside_fridge";
    default:
      return null;
  }
}

function isHazardId(value: string): value is HazardId {
  return (HAZARD_IDS as readonly string[]).includes(value);
}

function isAddOnId(value: string): value is AddOnId {
  return (ADD_ON_IDS as readonly string[]).includes(value);
}

export function assessmentToJson(assessment: IntakeAssessment): {
  guest_count: number | null;
  guest_phrase: string | null;
  hazards: HazardId[];
  suggested_add_ons: AddOnId[];
} {
  return {
    guest_count: assessment.guestCount,
    guest_phrase: assessment.guestPhrase,
    hazards: assessment.hazards,
    suggested_add_ons: assessment.suggestedAddOns,
  };
}

export function parseAssessment(input: unknown): IntakeAssessment | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const guestCount = raw.guest_count;
  let parsedCount: number | null;
  if (guestCount === null || guestCount === undefined) parsedCount = null;
  else if (typeof guestCount === "number" && Number.isInteger(guestCount) && guestCount >= 0 && guestCount <= 10_000) {
    parsedCount = guestCount;
  } else return null;

  const guestPhrase = raw.guest_phrase;
  let parsedPhrase: string | null;
  if (guestPhrase === null || guestPhrase === undefined) parsedPhrase = null;
  else if (typeof guestPhrase === "string" && guestPhrase.trim().length > 0 && guestPhrase.length <= 80) {
    parsedPhrase = guestPhrase.trim();
  } else return null;

  const hazardsRaw = raw.hazards ?? [];
  if (!Array.isArray(hazardsRaw)) return null;
  const hazards: HazardId[] = [];
  for (const item of hazardsRaw) {
    if (typeof item !== "string" || !isHazardId(item)) return null;
    if (!hazards.includes(item)) hazards.push(item);
  }

  const addOnsRaw = raw.suggested_add_ons ?? [];
  if (!Array.isArray(addOnsRaw)) return null;
  const suggestedAddOns: AddOnId[] = [];
  for (const item of addOnsRaw) {
    if (typeof item !== "string" || !isAddOnId(item)) return null;
    if (!suggestedAddOns.includes(item)) suggestedAddOns.push(item);
  }

  return {
    guestCount: parsedCount,
    guestPhrase: parsedPhrase,
    hazards,
    suggestedAddOns,
  };
}

type GuestHit = { count: number; phrase: string; qualified: boolean };

function qualifierWord(raw: string | undefined): string {
  if (!raw || raw === "~" || raw === "approximately" || raw === "roughly") return "about";
  if (raw === "around") return "around";
  return "about";
}

export function parseNote(note: string): IntakeAssessment {
  const hits: GuestHit[] = [];
  const qualified = /\b(about|around|roughly|approximately)\s+(\d{1,4})\s*-?\s*(?:persons?|people|guests?|friends?|attendees?)\b/gi;
  const tilde = /~\s*(\d{1,4})\s*-?\s*persons?\b/gi;
  const bare = /\b(\d{1,4})\s*-?\s*(?:persons?|people|guests?|friends?|attendees?)\b/gi;

  for (const match of note.matchAll(qualified)) {
    const count = Number(match[2]);
    const word = qualifierWord(match[1]?.toLowerCase());
    hits.push({ count, phrase: `${word} ${count} guests`, qualified: true });
  }
  for (const match of note.matchAll(tilde)) {
    const count = Number(match[1]);
    hits.push({ count, phrase: `about ${count} guests`, qualified: true });
  }
  for (const match of note.matchAll(bare)) {
    const count = Number(match[1]);
    hits.push({ count, phrase: `${count} guests`, qualified: false });
  }

  let best: GuestHit | null = null;
  for (const hit of hits) {
    if (!best || hit.count > best.count || (hit.count === best.count && hit.qualified && !best.qualified)) {
      best = hit;
    }
  }

  const hazards: HazardId[] = [];
  const patterns: Array<{ id: HazardId; pattern: RegExp }> = [
    { id: "broken_glass", pattern: /\bbroken glass\b/i },
    { id: "heavy_trash", pattern: /\bheavy trash\b/i },
    { id: "bodily_fluids", pattern: /\bvomit(?:ing)?\b|\bpuke\b|\bthrew up\b|\bthrow(?:ing)? up\b|\bbodily fluids?\b/i },
    { id: "biohazard", pattern: /\bbio[\s-]?hazard\b/i },
    { id: "sewage", pattern: /\bsewage\b|\bsewer\b/i },
    { id: "flooding", pattern: /\bflood(?:ing|ed|s)?\b/i },
    { id: "mold", pattern: /\bmolds?\b|\bmoulds?\b/i },
    { id: "unsafe_entry", pattern: /\bunsafe to enter\b|\bunsafe-to-enter\b|\bnot safe to enter\b|\bdo not enter\b/i },
  ];
  for (const entry of patterns) {
    if (entry.pattern.test(note)) hazards.push(entry.id);
  }

  const suggestedAddOns: AddOnId[] = [];
  if (/\bkitchen\b|\bdishes\b/i.test(note)) suggestedAddOns.push("dishes_kitchen");
  if (/\bfridge\b|\brefrigerator\b/i.test(note)) suggestedAddOns.push("inside_fridge");

  return {
    guestCount: best?.count ?? null,
    guestPhrase: best?.phrase ?? null,
    hazards,
    suggestedAddOns,
  };
}

export function classifyHazard(id: HazardId): "heads_up" | "pause" {
  switch (id) {
    case "broken_glass":
    case "heavy_trash":
      return "heads_up";
    case "bodily_fluids":
    case "biohazard":
    case "sewage":
    case "flooding":
    case "mold":
    case "unsafe_entry":
      return "pause";
    default:
      return assertNever(id);
  }
}

export type InterpretedIntake = {
  guestTier: GuestTier;
  guestCount: number | null;
  guestPhrase: string | null;
  bumpMessage: string | null;
  guestReviewNote: string | null;
  suggestedAddOns: AddOnId[];
  headsUp: HazardId[];
  pauseHazards: HazardId[];
  quote: Quote;
  review: Review;
  crewNote: string;
  reviewMessages: string[];
};

function higherTier(clicked: GuestTier, parsed: GuestTier | null): { tier: GuestTier; bumped: boolean } {
  if (!parsed || TIER_RANK[parsed] <= TIER_RANK[clicked]) return { tier: clicked, bumped: false };
  return { tier: parsed, bumped: true };
}

export function notedTierAbove(clicked: GuestTier, count: number | null): GuestTier | null {
  if (count === null) return null;
  const raised = higherTier(clicked, tierForCount(count));
  return raised.bumped ? raised.tier : null;
}

export function crewNoteFor(note: string, headsUp: readonly HazardId[]): string {
  const parts: string[] = [];
  if (headsUp.includes("broken_glass")) {
    parts.push(/patio/i.test(note) ? "Broken glass by patio" : "Broken glass on site");
  }
  if (headsUp.includes("heavy_trash")) parts.push("Heavy trash");
  return parts.join(". ");
}

export function reviewFor(input: {
  homeSize: HomeSize;
  totalCents: number;
  pause: boolean;
  intakeFailed: boolean;
}): Review {
  const reasons: ReviewReason[] = [];
  if (input.homeSize === "large_frat") reasons.push("large_home");
  if (input.totalCents > REVIEW_PRICE_CENTS) reasons.push("price_over_400");
  if (input.pause) reasons.push("pause_hazard");
  if (input.intakeFailed) reasons.push("intake_timeout");
  const first = reasons[0];
  if (!first) return { required: false };
  return { required: true, reasons: [first, ...reasons.slice(1)], decision: "pending" };
}

export function interpretIntake(input: {
  note: string;
  homeSize: HomeSize;
  requestedTier: GuestTier;
  addOns: readonly AddOnId[];
  assessment: IntakeAssessment;
  intakeFailed: boolean;
}): InterpretedIntake {
  const parsedTier = input.assessment.guestCount === null ? null : tierForCount(input.assessment.guestCount);
  const resolved = higherTier(input.requestedTier, parsedTier);
  const phrase =
    input.assessment.guestPhrase ??
    (input.assessment.guestCount === null ? null : `${input.assessment.guestCount} guests`);
  const bumpMessage =
    resolved.bumped && phrase
      ? `Your note mentioned ${phrase}, so we quoted the ${resolved.tier} tier.`
      : null;
  const guestReviewNote =
    resolved.bumped && phrase ? `Note says ${phrase}, not ${input.requestedTier}.` : null;

  const headsUp: HazardId[] = [];
  const pauseHazards: HazardId[] = [];
  for (const hazard of input.assessment.hazards) {
    const kind = classifyHazard(hazard);
    if (kind === "heads_up") headsUp.push(hazard);
    else pauseHazards.push(hazard);
  }

  const quote = priceQuote(input.homeSize, resolved.tier, input.addOns);
  const review = reviewFor({
    homeSize: input.homeSize,
    totalCents: quote.totalCents,
    pause: pauseHazards.length > 0,
    intakeFailed: input.intakeFailed,
  });

  return {
    guestTier: resolved.tier,
    guestCount: input.assessment.guestCount,
    guestPhrase: phrase,
    bumpMessage,
    guestReviewNote,
    suggestedAddOns: input.assessment.suggestedAddOns,
    headsUp,
    pauseHazards,
    quote,
    review,
    crewNote: crewNoteFor(input.note, headsUp),
    reviewMessages: review.required ? review.reasons.map(reviewReasonText) : [],
  };
}
