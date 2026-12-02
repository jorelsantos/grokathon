import { dateLabel, serviceDatesFrom } from "../domain/dates.ts";
import { formatDollars, formatHours, formatPrice, shortPlace } from "../domain/money.ts";
import {
  CANCEL_POLICY,
  addOnLabel,
  benchRoster,
  homeHint,
  homeLabel,
  intakeCheckFor,
  jobStatus,
  reviewReasonText,
  type DemoState,
  type Job,
  type Quote,
} from "../domain/types.ts";

function quoteView(quote: Quote, includePay: boolean) {
  const view = {
    total: formatPrice(quote.totalCents),
    totalCents: quote.totalCents,
    base: formatPrice(quote.baseCents),
    addOns: formatPrice(quote.addOnCents),
    cleanerCount: quote.cleanerCount,
    durationMinutes: quote.durationMinutes,
    durationHours: formatHours(quote.durationMinutes),
    lines: quote.lines.map((line) => ({ label: line.label, amount: formatPrice(line.amountCents) })),
    included: quote.included,
    priceKind: "flat" as const,
  };
  if (!includePay) return view;
  return {
    ...view,
    crewPay: formatDollars(quote.crewCents),
    perCleaner: formatDollars(quote.perCleanerCents),
    hourly: formatDollars(quote.hourlyCents),
  };
}

function addOnView(job: Job) {
  return job.addOns.map((id) => {
    const line = job.quote.lines.find((item) => item.label === addOnLabel(id));
    return {
      id,
      label: addOnLabel(id),
      price: formatPrice(line?.amountCents ?? 0),
    };
  });
}

function crewView(state: DemoState, job: Job, showPay: boolean) {
  return job.crewIds.map((id) => {
    const cleaner = state.cleaners.find((person) => person.id === id);
    const lead = job.leadId === id;
    return {
      id,
      name: cleaner?.name ?? id,
      lead,
      phone: lead ? (cleaner?.phone ?? null) : null,
      ...(showPay
        ? {
            pay: {
              perCleaner: formatDollars(job.quote.perCleanerCents),
              hourly: formatDollars(job.quote.hourlyCents),
            },
          }
        : {}),
    };
  });
}

export function customerJob(state: DemoState, job: Job) {
  return {
    id: job.id,
    status: jobStatus(job),
    address: job.address,
    shortPlace: shortPlace(job.address),
    note: job.note,
    homeSize: job.homeSize,
    homeLabel: homeLabel(job.homeSize),
    homeHint: homeHint(job.homeSize),
    guestTier: job.guestTier,
    requestedGuestTier: job.requestedGuestTier,
    guestCount: job.guestCount,
    guestPhrase: job.guestPhrase,
    addOns: addOnView(job),
    suggestedAddOns: job.suggestedAddOns,
    hasPhotos: job.hasPhotos,
    photos: job.photos.map((photo) => ({ name: photo.name, contentType: photo.contentType })),
    quote: quoteView(job.quote, false),
    bumpMessage: job.bumpMessage,
    reviewRequired: job.review.required,
    reviewMessages: job.review.required ? job.review.reasons.map(reviewReasonText) : [],
    cancelPolicy: CANCEL_POLICY,
    arrivalWindow: job.arrivalWindow,
    whenLabel: job.whenLabel,
    serviceDate: job.serviceDate,
    serviceDateLabel: dateLabel(job.serviceDate),
    crew: crewView(state, job, false),
    crewNote: job.crewNote,
    updates: job.updates.map((update) => ({ at: update.at, label: update.label, text: update.text })),
    dispatchPhone: state.dispatchPhone,
    checkedByGrok: job.automation.intake === "grok" || job.automation.dispatch === "grok",
    intakeCheck: intakeCheckFor(job.automation.intake),
  };
}

export function opsJob(state: DemoState, job: Job) {
  return {
    ...customerJob(state, job),
    quote: quoteView(job.quote, true),
    crew: crewView(state, job, true),
    guestReviewNote: job.guestReviewNote,
    review: job.review.required
      ? { required: true, reasons: job.review.reasons, decision: job.review.decision }
      : { required: false },
    headsUp: job.headsUp,
    pauseHazards: job.pauseHazards,
    supplies: job.supplies,
    routeNote: job.routeNote,
    automation: { intake: job.automation.intake, dispatch: job.automation.dispatch },
    payout: job.payout,
  };
}

export function opsState(state: DemoState, date = state.serviceDate, today = new Date()) {
  const jobs = state.jobs.filter((job) => job.serviceDate === date);
  const day = state.roster[date] ?? benchRoster();
  const dates = offeredDates(state, today);
  return {
    service: "Spiffy",
    market: state.market,
    serviceDate: date,
    serviceDateLabel: dateLabel(date),
    dates: dates.map((value) => ({ date: value, label: dateLabel(value) })),
    dispatchPhone: state.dispatchPhone,
    cancelPolicy: CANCEL_POLICY,
    needsReview: jobs.filter((job) => jobStatus(job) === "needs_review").length,
    roster: state.cleaners.map((cleaner) => {
      const status = day[cleaner.id] ?? "bench";
      const job =
        status === "assigned"
          ? jobs.find((item) => item.progress !== "done" && item.crewIds.includes(cleaner.id))
          : undefined;
      return {
        id: cleaner.id,
        name: cleaner.name,
        phone: cleaner.phone,
        sunday: status,
        lead: job?.leadId === cleaner.id,
        jobId: job?.id ?? null,
        shortPlace: job ? shortPlace(job.address) : null,
        pay: job
          ? {
              perCleaner: formatDollars(job.quote.perCleanerCents),
              hourly: formatDollars(job.quote.hourlyCents),
            }
          : null,
      };
    }),
    jobs: jobs.map((job) => opsJob(state, job)),
  };
}

function offeredDates(state: DemoState, today: Date): string[] {
  const values = new Set<string>([
    state.serviceDate,
    ...serviceDatesFrom(today),
    ...state.jobs.map((job) => job.serviceDate),
  ]);
  return [...values].sort();
}
