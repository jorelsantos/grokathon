export const ROSTER_IDS = [
  "john",
  "maya",
  "dre",
  "priya",
  "sam",
  "marcus",
  "devon",
  "elena",
  "tessa",
  "noah",
] as const;

export type RosterId = (typeof ROSTER_IDS)[number];

export const HOME_SIZES = ["apartment", "house", "large_frat"] as const;
export type HomeSize = (typeof HOME_SIZES)[number];

export const GUEST_TIERS = ["<25", "25-60", "60+"] as const;
export type GuestTier = (typeof GUEST_TIERS)[number];

export const ADD_ON_IDS = ["dishes_kitchen", "inside_fridge"] as const;
export type AddOnId = (typeof ADD_ON_IDS)[number];

export const HAZARD_IDS = [
  "broken_glass",
  "heavy_trash",
  "bodily_fluids",
  "biohazard",
  "sewage",
  "flooding",
  "mold",
  "unsafe_entry",
] as const;
export type HazardId = (typeof HAZARD_IDS)[number];

export const REVIEW_REASONS = [
  "large_home",
  "price_over_400",
  "pause_hazard",
  "intake_timeout",
] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

export const CANCEL_POLICY =
  "Free cancellation up to 24 hours before arrival, 50% fee inside 24 hours, non-refundable once dispatched.";

export const TRASH_TO_CURB = "Bagging trash to the curb bins";

export const REVIEW_PRICE_CENTS = 40_000;

export type SundayStatus = "assigned" | "bench" | "off";

export type Review =
  | { required: false }
  | {
      required: true;
      reasons: [ReviewReason, ...ReviewReason[]];
      decision: "pending" | "approved" | "held";
    };

export type PhotoMeta = {
  name: string;
  contentType: string | null;
};

export type QuoteLine = {
  label: string;
  amountCents: number;
};

export type Quote = {
  baseCents: number;
  addOnCents: number;
  totalCents: number;
  crewCents: number;
  perCleanerCents: number;
  hourlyCents: number;
  cleanerCount: number;
  durationMinutes: number;
  lines: QuoteLine[];
  included: string[];
};

export type Update = {
  at: string;
  label: string;
  text: string;
};

export type JobStatus =
  | "quoted"
  | "needs_review"
  | "confirmed"
  | "dispatched"
  | "on_the_way"
  | "done"
  | "held";

export type JobProgress = "on_the_way" | "done";

export type Payout = {
  crewCents: number;
  perCleanerCents: number;
};

export type AutomationStatus = "grok" | "waiting" | "local_fallback" | "not_wired";

export type IntakeCheck = "waiting" | "checked" | "local" | "demo";

export function intakeCheckFor(status: AutomationStatus): IntakeCheck {
  switch (status) {
    case "waiting":
      return "waiting";
    case "grok":
      return "checked";
    case "local_fallback":
      return "local";
    case "not_wired":
      return "demo";
    default:
      return assertNever(status);
  }
}

export type JobAutomation = {
  intake: AutomationStatus;
  dispatch: AutomationStatus;
};

export type Cleaner = {
  id: RosterId;
  name: string;
  phone: string | null;
};

export function benchRoster(): Record<RosterId, SundayStatus> {
  const roster = {} as Record<RosterId, SundayStatus>;
  for (const id of ROSTER_IDS) roster[id] = "bench";
  return roster;
}

export type Job = {
  id: string;
  callbackToken: string;
  idempotencyKey: string | null;
  createdAt: string;
  note: string;
  address: string;
  preferredWindow: string;
  arrivalWindow: string;
  whenLabel: string;
  homeSize: HomeSize;
  requestedGuestTier: GuestTier;
  guestTier: GuestTier;
  guestCount: number | null;
  guestPhrase: string | null;
  bumpMessage: string | null;
  guestReviewNote: string | null;
  addOns: AddOnId[];
  suggestedAddOns: AddOnId[];
  photos: PhotoMeta[];
  hasPhotos: boolean;
  quote: Quote;
  headsUp: HazardId[];
  pauseHazards: HazardId[];
  review: Review;
  confirmed: boolean;
  dispatchLocked: boolean;
  crewIds: RosterId[];
  leadId: RosterId | null;
  supplies: string[];
  routeNote: string[];
  crewNote: string;
  updates: Update[];
  automation: JobAutomation;
  serviceDate: string;
  progress: JobProgress | null;
  payout: Payout | null;
};

export type DemoState = {
  market: string;
  serviceDate: string;
  serviceDateLabel: string;
  dispatchPhone: string;
  cleaners: Cleaner[];
  roster: Record<string, Record<RosterId, SundayStatus>>;
  jobs: Job[];
};

export type IntakeAssessment = {
  guestCount: number | null;
  guestPhrase: string | null;
  hazards: HazardId[];
  suggestedAddOns: AddOnId[];
};

export type DispatchPlan = {
  cleanerIds: RosterId[];
  leadId: RosterId;
  arrivalWindow: string;
  supplies: string[];
  routeNote: string[];
};

export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

export function jobStatus(job: Pick<Job, "confirmed" | "dispatchLocked" | "review" | "progress">): JobStatus {
  if (job.review.required && job.review.decision === "held") return "held";
  if (job.dispatchLocked && job.progress === "done") return "done";
  if (job.dispatchLocked && job.progress === "on_the_way") return "on_the_way";
  if (job.dispatchLocked) return "dispatched";
  if (job.review.required && job.review.decision === "pending") return "needs_review";
  if (job.confirmed) return "confirmed";
  return "quoted";
}

export function homeLabel(size: HomeSize): string {
  switch (size) {
    case "apartment":
      return "Apartment";
    case "house":
      return "House";
    case "large_frat":
      return "Large / Frat";
    default:
      return assertNever(size);
  }
}

export function homeHint(size: HomeSize): string {
  switch (size) {
    case "apartment":
      return "Under 1,000 sq ft";
    case "house":
      return "3-5 bedrooms";
    case "large_frat":
      return "6+ bedrooms";
    default:
      return assertNever(size);
  }
}

export function addOnLabel(id: AddOnId): string {
  switch (id) {
    case "dishes_kitchen":
      return "Dishes & kitchen reset";
    case "inside_fridge":
      return "Inside fridge";
    default:
      return assertNever(id);
  }
}

export function reviewReasonText(reason: ReviewReason): string {
  switch (reason) {
    case "large_home":
      return "Our team reviews large houses before confirming.";
    case "price_over_400":
      return "Our team reviews quotes over $400 before confirming.";
    case "pause_hazard":
      return "Our team needs to review this note before anyone goes in.";
    case "intake_timeout":
      return "The live intake did not answer in time, so we priced this locally and held dispatch for review.";
    default:
      return assertNever(reason);
  }
}

export function isRosterId(value: string): value is RosterId {
  return (ROSTER_IDS as readonly string[]).includes(value);
}
