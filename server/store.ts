import fs from "node:fs";
import { timingSafeEqual } from "node:crypto";

import { dateLabel } from "../domain/dates.ts";
import { buildDemoState, parseSeed } from "../domain/demo.ts";
import { crewNoteFor, interpretIntake, parseAssessment, parseNote, type InterpretedIntake } from "../domain/intake.ts";
import { clockLabel, shortPlace } from "../domain/money.ts";
import {
  arrivalWindowFromPreferred,
  orderCrew,
  parseDispatchPlan,
  routeNote,
  supplyList,
} from "../domain/plan.ts";
import {
  assertNever,
  benchRoster,
  isRosterId,
  type DemoState,
  type DispatchPlan,
  type IntakeAssessment,
  type Job,
  type JobProgress,
  type ReviewReason,
  type RosterId,
  type SundayStatus,
} from "../domain/types.ts";
import type { InquiryInput } from "./parseRequest.ts";
import { redactString } from "./redact.ts";
import { postJson } from "./webhooks.ts";

export type StoreFailure =
  | { ok: false; code: "not_found" }
  | { ok: false; code: "bad_token" }
  | { ok: false; code: "invalid"; error: string }
  | { ok: false; code: "conflict"; error: string };

export type StoreSuccess<T> = { ok: true; value: T };
export type StoreResult<T> = StoreSuccess<T> | StoreFailure;

export type StoreOptions = {
  seedPath: string;
  now: () => Date;
  createId: () => string;
  createToken: () => string;
  intakeWebhookUrl: string | null;
  dispatchWebhookUrl: string | null;
  intakeWebhookSecret: string | null;
  dispatchWebhookSecret: string | null;
  publicBaseUrl: string | null;
  webhookTimeoutMs: number;
  callbackWindowMs: number;
  fetchImpl: typeof fetch;
  logger: (message: string) => void;
};

function looksLikeIntake(json: unknown): boolean {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false;
  return ["guest_count", "guest_phrase", "hazards", "suggested_add_ons"].some((key) => key in json);
}

function tokenMatches(stored: string, provided: string): boolean {
  const left = Buffer.from(stored);
  const right = Buffer.from(provided);
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export class Store {
  private state: DemoState;
  private readonly confirmInflight = new Map<string, Promise<StoreResult<Job>>>();
  private readonly intakeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly dispatchTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly options: StoreOptions) {
    this.state = this.freshState();
  }

  getState(): DemoState {
    return this.state;
  }

  log(message: string): void {
    this.options.logger(redactString(message, this.secrets()));
  }

  reset(): DemoState {
    this.confirmInflight.clear();
    this.clearTimers();
    this.state = this.freshState();
    return this.state;
  }

  dispose(): void {
    this.confirmInflight.clear();
    this.clearTimers();
  }

  job(id: string): Job | undefined {
    return this.state.jobs.find((item) => item.id === id);
  }

  async createInquiry(input: InquiryInput, idempotencyKey: string | null): Promise<Job> {
    if (idempotencyKey) {
      const existing = this.state.jobs.find((item) => item.idempotencyKey === idempotencyKey);
      if (existing) return this.mustJob(existing.id);
    }
    const local = parseNote(input.note);
    const job = this.insertJob(input, local, idempotencyKey);
    if (!this.options.intakeWebhookUrl) return job;
    job.automation = { ...job.automation, intake: "waiting" };
    void this.finishIntake(job.id);
    return job;
  }

  applyQuote(jobId: string, token: string, assessment: IntakeAssessment): StoreResult<Job> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    if (!tokenMatches(job.callbackToken, token)) return { ok: false, code: "bad_token" };
    if (job.dispatchLocked) return { ok: false, code: "conflict", error: "This job is already dispatched." };
    this.acceptIntake(job, assessment);
    return { ok: true, value: job };
  }

  async confirm(jobId: string): Promise<StoreResult<Job>> {
    const existing = this.confirmInflight.get(jobId);
    if (existing) return existing;
    const run = this.confirmOnce(jobId);
    this.confirmInflight.set(jobId, run);
    try {
      return await run;
    } finally {
      this.confirmInflight.delete(jobId);
    }
  }

  dispatch(jobId: string, token: string, plan: DispatchPlan | null): StoreResult<Job> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    if (!tokenMatches(job.callbackToken, token)) return { ok: false, code: "bad_token" };
    if (job.dispatchLocked) return { ok: true, value: job };
    if (!job.confirmed) return { ok: false, code: "conflict", error: "The customer has not confirmed this booking." };
    if (job.review.required && job.review.decision !== "approved") {
      return { ok: false, code: "conflict", error: "An operator has to approve this booking before dispatch." };
    }
    const waiting = job.automation.dispatch === "waiting";
    if (plan && !this.assignPlan(job, plan)) {
      return { ok: false, code: "conflict", error: "That crew is not free that day." };
    }
    if (!this.crewFits(job)) {
      const fallback = this.builtInPlan(job);
      if (!fallback || !this.assignPlan(job, fallback)) {
        return { ok: false, code: "conflict", error: "Not enough cleaners are free that day." };
      }
    }
    if (waiting) {
      this.clearDispatchTimer(job.id);
      job.automation = { ...job.automation, dispatch: "grok" };
      this.addUpdate(job, "Grok Bot assigned the crew.");
    }
    if (this.canLock(job)) this.lock(job, "Crew dispatched.");
    return { ok: true, value: job };
  }

  review(jobId: string, decision: "approve" | "hold"): StoreResult<Job> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    if (!job.review.required) return { ok: false, code: "conflict", error: "This booking is not waiting for review." };
    if (decision === "hold") {
      job.review = { required: true, reasons: job.review.reasons, decision: "held" };
      job.dispatchLocked = false;
      return { ok: true, value: job };
    }
    job.review = { required: true, reasons: job.review.reasons, decision: "approved" };
    if (!job.confirmed) return { ok: true, value: job };
    if (!this.crewFits(job)) {
      const plan = this.builtInPlan(job);
      if (!plan || !this.assignPlan(job, plan)) {
        return { ok: false, code: "conflict", error: "Not enough cleaners are free that day." };
      }
    }
    this.lock(job, `${shortPlace(job.address)} approved and dispatched.`);
    return { ok: true, value: job };
  }

  drop(jobId: string, cleanerIdOrName: string): StoreResult<Job> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    const cleaner = this.findCleaner(cleanerIdOrName);
    if (!cleaner) return { ok: false, code: "invalid", error: "That cleaner is not on the Spiffy crew." };
    if (job.progress === "done") return { ok: false, code: "conflict", error: "This cleanup is already done." };
    if (!job.crewIds.includes(cleaner.id)) {
      const already = job.updates.some((update) => update.text.includes(`replaced ${cleaner.name}.`));
      if (already) return { ok: true, value: job };
      return { ok: false, code: "conflict", error: `${cleaner.name} is not on this crew.` };
    }
    const roster = this.rosterFor(job.serviceDate);
    const bench = this.state.cleaners.find((person) => roster[person.id] === "bench");
    if (!bench) return { ok: false, code: "conflict", error: "Nobody is free on the bench." };
    if (!job.leadId) return { ok: false, code: "conflict", error: "This crew has no lead." };
    const arrival = job.arrivalWindow;
    roster[cleaner.id] = "off";
    roster[bench.id] = "assigned";
    const nextCrew = job.crewIds.map((id) => (id === cleaner.id ? bench.id : id));
    const leadId = job.leadId === cleaner.id ? bench.id : job.leadId;
    job.crewIds = orderCrew(nextCrew, leadId);
    job.leadId = leadId;
    job.arrivalWindow = arrival;
    this.refreshPlan(job);
    this.addUpdate(job, `${bench.name} replaced ${cleaner.name}. Arrival window unchanged.`);
    return { ok: true, value: job };
  }

  progress(jobId: string, step: JobProgress): StoreResult<Job> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    if (!job.dispatchLocked) return { ok: false, code: "conflict", error: "This job is not dispatched." };
    if (job.progress === "done") {
      if (step === "done") return { ok: true, value: job };
      return { ok: false, code: "conflict", error: "This cleanup is already done." };
    }
    if (step === "on_the_way") {
      if (job.progress === "on_the_way") return { ok: true, value: job };
      job.progress = "on_the_way";
      this.addUpdate(job, "Crew is on the way.");
      return { ok: true, value: job };
    }
    this.finish(job);
    return { ok: true, value: job };
  }

  private freshState(): DemoState {
    const raw = JSON.parse(fs.readFileSync(this.options.seedPath, "utf8")) as unknown;
    const parsed = parseSeed(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    return buildDemoState(parsed.seed, () => this.options.createToken());
  }

  private secrets(): string[] {
    const secrets = this.state.jobs.map((job) => job.callbackToken);
    if (this.options.intakeWebhookSecret) secrets.push(this.options.intakeWebhookSecret);
    if (this.options.dispatchWebhookSecret) secrets.push(this.options.dispatchWebhookSecret);
    return secrets;
  }

  private mustJob(id: string): Job {
    const job = this.job(id);
    if (!job) throw new Error(`Missing job ${id}.`);
    return job;
  }

  private cleaner(id: RosterId) {
    return this.state.cleaners.find((person) => person.id === id);
  }

  private findCleaner(idOrName: string) {
    const key = idOrName.trim().toLowerCase();
    return this.state.cleaners.find((person) => person.id === key || person.name.toLowerCase() === key);
  }

  private interpret(job: Job, assessment: IntakeAssessment, intakeFailed: boolean): InterpretedIntake {
    return interpretIntake({
      note: job.note,
      homeSize: job.homeSize,
      requestedTier: job.requestedGuestTier,
      addOns: job.addOns,
      assessment,
      intakeFailed,
    });
  }

  private insertJob(input: InquiryInput, assessment: IntakeAssessment, idempotencyKey: string | null): Job {
    const interpreted = interpretIntake({
      note: input.note,
      homeSize: input.homeSize,
      requestedTier: input.guestTier,
      addOns: input.addOns,
      assessment,
      intakeFailed: false,
    });
    const arrivalWindow = input.preferredWindow
      ? arrivalWindowFromPreferred(input.preferredWindow)
      : "10:00\u201310:30 AM";
    const serviceDate = input.serviceDate ?? this.state.serviceDate;
    this.rosterFor(serviceDate);
    const job: Job = {
      id: this.options.createId(),
      callbackToken: this.options.createToken(),
      idempotencyKey,
      createdAt: this.options.now().toISOString(),
      note: input.note,
      address: input.address,
      preferredWindow: input.preferredWindow,
      arrivalWindow,
      whenLabel: input.preferredWindow || dateLabel(serviceDate),
      serviceDate,
      homeSize: input.homeSize,
      requestedGuestTier: input.guestTier,
      guestTier: interpreted.guestTier,
      guestCount: interpreted.guestCount,
      guestPhrase: interpreted.guestPhrase,
      bumpMessage: interpreted.bumpMessage,
      guestReviewNote: interpreted.guestReviewNote,
      addOns: [...input.addOns],
      suggestedAddOns: interpreted.suggestedAddOns,
      photos: input.photos.map((photo) => ({ ...photo })),
      hasPhotos: input.hasPhotos,
      quote: interpreted.quote,
      headsUp: interpreted.headsUp,
      pauseHazards: interpreted.pauseHazards,
      review: interpreted.review,
      confirmed: false,
      dispatchLocked: false,
      crewIds: [],
      leadId: null,
      supplies: [],
      routeNote: [],
      crewNote: interpreted.crewNote,
      updates: [],
      automation: { intake: "not_wired", dispatch: "not_wired" },
      progress: null,
      payout: null,
    };
    this.state.jobs.push(job);
    return job;
  }

  private writeInterpretation(job: Job, interpreted: InterpretedIntake, restaff: boolean): void {
    job.guestTier = interpreted.guestTier;
    job.guestCount = interpreted.guestCount;
    job.guestPhrase = interpreted.guestPhrase;
    job.bumpMessage = interpreted.bumpMessage;
    job.guestReviewNote = interpreted.guestReviewNote;
    job.suggestedAddOns = interpreted.suggestedAddOns;
    job.quote = interpreted.quote;
    job.headsUp = interpreted.headsUp;
    job.pauseHazards = interpreted.pauseHazards;
    job.review = interpreted.review;
    job.crewNote = interpreted.crewNote;
    if (job.review.required) job.dispatchLocked = false;
    if (restaff) this.alignCrew(job);
    else if (job.leadId) this.refreshPlan(job);
  }

  private async finishIntake(jobId: string): Promise<void> {
    const url = this.options.intakeWebhookUrl;
    const job = this.job(jobId);
    if (!url || !job) return;
    const result = await postJson({
      url,
      body: this.intakePayload(job),
      timeoutMs: this.options.webhookTimeoutMs,
      fetchImpl: this.options.fetchImpl,
      logger: (message) => this.log(message),
      bearerToken: this.options.intakeWebhookSecret,
    });
    const current = this.job(jobId);
    if (!current || current.automation.intake !== "waiting") return;
    switch (result.kind) {
      case "failed":
        this.markIntakeFallback(current, false);
        return;
      case "result": {
        const assessment = looksLikeIntake(result.json) ? parseAssessment(result.json) : null;
        if (assessment) {
          this.acceptIntake(current, assessment);
          return;
        }
        this.armIntakeTimer(current);
        return;
      }
      case "accepted":
        this.armIntakeTimer(current);
        return;
      default:
        assertNever(result);
    }
  }

  private intakePayload(job: Job) {
    const callbackPath = `/api/jobs/${job.id}/quote`;
    return {
      event: "intake",
      job_id: job.id,
      callback_path: callbackPath,
      ...(this.callbackUrl(callbackPath) ? { callback_url: this.callbackUrl(callbackPath) } : {}),
      callback_token: job.callbackToken,
      inquiry: {
        note: job.note,
        home_size: job.homeSize,
        guest_tier: job.requestedGuestTier,
        add_ons: job.addOns,
        photos: job.photos,
        has_photos: job.hasPhotos,
        address: job.address,
        preferred_window: job.preferredWindow,
      },
    };
  }

  private dispatchPayload(job: Job) {
    const callbackPath = `/api/jobs/${job.id}/dispatch`;
    return {
      event: "dispatch",
      job_id: job.id,
      callback_path: callbackPath,
      ...(this.callbackUrl(callbackPath) ? { callback_url: this.callbackUrl(callbackPath) } : {}),
      callback_token: job.callbackToken,
      available_cleaners: this.state.cleaners
        .filter((person) => this.rosterFor(job.serviceDate)[person.id] === "bench")
        .map((person) => ({ id: person.id, name: person.name, role: "cleaner" })),
      job: {
        address: job.address,
        arrival_window: job.arrivalWindow,
        home_size: job.homeSize,
        guest_tier: job.guestTier,
        add_ons: job.addOns,
        cleaner_count: job.quote.cleanerCount,
        duration_minutes: job.quote.durationMinutes,
        heads_up: job.headsUp,
        pause: job.pauseHazards.length > 0,
        total_cents: job.quote.totalCents,
        crew_note: job.crewNote,
      },
    };
  }

  private callbackUrl(callbackPath: string): string | null {
    const base = this.options.publicBaseUrl;
    if (!base) return null;
    return `${base.replace(/\/$/, "")}${callbackPath}`;
  }

  private async confirmOnce(jobId: string): Promise<StoreResult<Job>> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    if (job.review.required && job.review.decision === "held") {
      return { ok: false, code: "conflict", error: "This booking is on hold." };
    }
    if (job.confirmed) return { ok: true, value: job };
    if (!this.options.dispatchWebhookUrl) return this.useLocalDispatch(job, false);

    job.confirmed = true;
    job.automation = { ...job.automation, dispatch: "waiting" };
    this.addUpdate(job, "Booking confirmed.");
    const result = await postJson({
      url: this.options.dispatchWebhookUrl,
      body: this.dispatchPayload(job),
      timeoutMs: this.options.webhookTimeoutMs,
      fetchImpl: this.options.fetchImpl,
      logger: (message) => this.log(message),
      bearerToken: this.options.dispatchWebhookSecret,
    });
    const current = this.job(jobId);
    if (!current) return { ok: false, code: "not_found" };
    if (current.dispatchLocked || current.automation.dispatch !== "waiting") return { ok: true, value: current };
    switch (result.kind) {
      case "failed":
        return this.useLocalDispatch(current, true);
      case "result": {
        const plan = parseDispatchPlan(result.json);
        if (plan) return this.useGrokPlan(current, plan);
        this.armDispatchTimer(current);
        return { ok: true, value: current };
      }
      case "accepted":
        this.armDispatchTimer(current);
        return { ok: true, value: current };
      default:
        return assertNever(result);
    }
  }

  private useGrokPlan(job: Job, plan: DispatchPlan): StoreResult<Job> {
    if (!this.assignPlan(job, plan)) {
      job.confirmed = false;
      job.automation = { ...job.automation, dispatch: "not_wired" };
      job.updates = job.updates.filter((update) => update.text !== "Booking confirmed.");
      return { ok: false, code: "conflict", error: "That crew is not free that day." };
    }
    this.clearDispatchTimer(job.id);
    job.automation = { ...job.automation, dispatch: "grok" };
    this.addUpdate(job, "Grok Bot assigned the crew.");
    if (this.canLock(job)) this.lock(job, "Crew dispatched.");
    return { ok: true, value: job };
  }

  private useLocalDispatch(job: Job, fromWebhook: boolean): StoreResult<Job> {
    this.clearDispatchTimer(job.id);
    if (fromWebhook || this.canLock(job)) {
      const plan = this.builtInPlan(job);
      if (!plan || !this.assignPlan(job, plan)) {
        if (fromWebhook) {
          job.automation = { ...job.automation, dispatch: "local_fallback" };
          this.addUpdate(job, "Grok Bot did not reply in time; local dispatch used.");
        }
        return { ok: false, code: "conflict", error: "Not enough cleaners are free that day." };
      }
    }
    job.confirmed = true;
    job.automation = { ...job.automation, dispatch: fromWebhook ? "local_fallback" : "not_wired" };
    this.addUpdate(job, "Booking confirmed.");
    if (fromWebhook) this.addUpdate(job, "Grok Bot did not reply in time; local dispatch used.");
    if (this.canLock(job) && job.leadId) this.lock(job, "Crew dispatched.");
    return { ok: true, value: job };
  }

  private canLock(job: Job): boolean {
    return !job.review.required || job.review.decision === "approved";
  }

  private crewFits(job: Job): boolean {
    return job.leadId !== null && job.crewIds.length === job.quote.cleanerCount && job.crewIds.includes(job.leadId);
  }

  private builtInPlan(job: Job): DispatchPlan | null {
    if (this.crewFits(job) && job.leadId) {
      return {
        cleanerIds: orderCrew(job.crewIds, job.leadId),
        leadId: job.leadId,
        arrivalWindow: job.arrivalWindow,
        supplies: supplyList(job.headsUp, job.addOns),
        routeNote: this.noteFor(job, job.leadId, job.crewIds),
      };
    }
    const roster = this.rosterFor(job.serviceDate);
    const ids = this.state.cleaners.filter((person) => roster[person.id] === "bench").map((person) => person.id);
    if (ids.length < job.quote.cleanerCount) return null;
    const chosen = ids.slice(0, job.quote.cleanerCount);
    const leadId = chosen[0];
    if (!leadId) return null;
    return {
      cleanerIds: chosen,
      leadId,
      arrivalWindow: job.arrivalWindow,
      supplies: supplyList(job.headsUp, job.addOns),
      routeNote: this.noteFor(job, leadId, chosen),
    };
  }

  private noteFor(job: Job, leadId: RosterId, crewIds: readonly RosterId[]): string[] {
    const lead = this.cleaner(leadId);
    return routeNote({
      address: job.address,
      arrivalWindow: job.arrivalWindow,
      crewNote: job.crewNote,
      addOns: job.addOns,
      leadName: lead?.name ?? "The lead",
      cleanerCount: crewIds.length,
    });
  }

  private assignPlan(job: Job, plan: DispatchPlan): boolean {
    if (plan.cleanerIds.length !== job.quote.cleanerCount) return false;
    if (!plan.cleanerIds.every((id) => isRosterId(id))) return false;
    const previous = [...job.crewIds];
    const previousLead = job.leadId;
    this.releaseCrew(job);
    const roster = this.rosterFor(job.serviceDate);
    const free = plan.cleanerIds.every((id) => roster[id] === "bench");
    if (!free) {
      if (previousLead) this.commitCrew(job, previous, previousLead);
      return false;
    }
    this.commitCrew(job, plan.cleanerIds, plan.leadId);
    job.supplies = [...plan.supplies];
    job.routeNote = [...plan.routeNote];
    return true;
  }

  private alignCrew(job: Job): void {
    if (this.crewFits(job)) {
      this.refreshPlan(job);
      return;
    }
    this.releaseCrew(job);
    const plan = this.builtInPlan(job);
    if (!plan) {
      job.supplies = [];
      job.routeNote = [];
      return;
    }
    this.assignPlan(job, plan);
  }

  private rosterFor(date: string): Record<RosterId, SundayStatus> {
    const existing = this.state.roster[date];
    if (existing) return existing;
    const created = benchRoster();
    this.state.roster[date] = created;
    return created;
  }

  private finish(job: Job): void {
    if (job.progress === "done") return;
    if (!job.payout) {
      job.payout = { crewCents: job.quote.crewCents, perCleanerCents: job.quote.perCleanerCents };
    }
    const roster = this.rosterFor(job.serviceDate);
    for (const id of job.crewIds) {
      if (roster[id] === "assigned") roster[id] = "bench";
    }
    job.progress = "done";
    this.addUpdate(job, "Cleanup complete.");
  }

  private releaseCrew(job: Job): void {
    const roster = this.rosterFor(job.serviceDate);
    for (const id of job.crewIds) {
      if (roster[id] === "assigned") roster[id] = "bench";
    }
    job.crewIds = [];
    job.leadId = null;
  }

  private commitCrew(job: Job, ids: readonly RosterId[], leadId: RosterId): void {
    const roster = this.rosterFor(job.serviceDate);
    for (const id of ids) roster[id] = "assigned";
    job.crewIds = orderCrew(ids, leadId);
    job.leadId = leadId;
    this.refreshPlan(job);
  }

  private refreshPlan(job: Job): void {
    if (!job.leadId) return;
    job.supplies = supplyList(job.headsUp, job.addOns);
    job.routeNote = this.noteFor(job, job.leadId, job.crewIds);
  }

  private addUpdate(job: Job, text: string): void {
    if (job.updates.some((update) => update.text === text)) return;
    const now = this.options.now();
    job.updates.unshift({ at: now.toISOString(), label: clockLabel(now), text });
  }

  private lock(job: Job, text: string): void {
    if (job.automation.dispatch === "waiting") {
      this.clearDispatchTimer(job.id);
      job.automation = { ...job.automation, dispatch: "local_fallback" };
    }
    if (job.dispatchLocked) return;
    job.dispatchLocked = true;
    this.addUpdate(job, text);
  }

  private acceptIntake(job: Job, assessment: IntakeAssessment): void {
    const waiting = job.automation.intake === "waiting";
    if (job.confirmed || job.automation.intake === "local_fallback") this.addCrewSignals(job, assessment);
    else this.writeInterpretation(job, this.interpret(job, assessment, false), false);
    if (!waiting) return;
    this.clearIntakeTimer(job.id);
    job.automation = { ...job.automation, intake: "grok" };
    this.addUpdate(job, "Grok Bot checked the note.");
  }

  private addCrewSignals(job: Job, assessment: IntakeAssessment): void {
    const interpreted = this.interpret(job, assessment, false);
    for (const hazard of interpreted.headsUp) {
      if (!job.headsUp.includes(hazard)) job.headsUp.push(hazard);
    }
    for (const hazard of interpreted.pauseHazards) {
      if (!job.pauseHazards.includes(hazard)) job.pauseHazards.push(hazard);
    }
    job.crewNote = crewNoteFor(job.note, job.headsUp);
    if (interpreted.pauseHazards.length > 0) this.addReviewReason(job, "pause_hazard");
    if (job.leadId) this.refreshPlan(job);
  }

  private addReviewReason(job: Job, reason: ReviewReason): void {
    if (!job.review.required) {
      job.review = { required: true, reasons: [reason], decision: "pending" };
      return;
    }
    if (job.review.reasons.includes(reason)) return;
    const reasons = [...job.review.reasons, reason];
    const first = reasons[0];
    if (!first) return;
    const reopen = reason === "pause_hazard" && job.review.decision === "approved";
    job.review = {
      required: true,
      reasons: [first, ...reasons.slice(1)],
      decision: job.review.decision === "held" ? "held" : reopen ? "pending" : job.review.decision,
    };
  }

  private markIntakeFallback(job: Job, timedOut: boolean): void {
    if (job.automation.intake !== "waiting") return;
    this.clearIntakeTimer(job.id);
    job.automation = { ...job.automation, intake: "local_fallback" };
    this.addReviewReason(job, "intake_timeout");
    if (timedOut) this.addUpdate(job, "Grok Bot did not reply in time; local rules used.");
  }

  private armIntakeTimer(job: Job): void {
    this.clearIntakeTimer(job.id);
    const timer = setTimeout(() => {
      this.intakeTimers.delete(job.id);
      const current = this.job(job.id);
      if (!current || current.automation.intake !== "waiting") return;
      this.markIntakeFallback(current, true);
    }, this.options.callbackWindowMs);
    timer.unref();
    this.intakeTimers.set(job.id, timer);
  }

  private armDispatchTimer(job: Job): void {
    this.clearDispatchTimer(job.id);
    const timer = setTimeout(() => {
      this.dispatchTimers.delete(job.id);
      const current = this.job(job.id);
      if (!current || current.automation.dispatch !== "waiting" || current.dispatchLocked) return;
      this.useLocalDispatch(current, true);
    }, this.options.callbackWindowMs);
    timer.unref();
    this.dispatchTimers.set(job.id, timer);
  }

  private clearIntakeTimer(jobId: string): void {
    const timer = this.intakeTimers.get(jobId);
    if (!timer) return;
    clearTimeout(timer);
    this.intakeTimers.delete(jobId);
  }

  private clearDispatchTimer(jobId: string): void {
    const timer = this.dispatchTimers.get(jobId);
    if (!timer) return;
    clearTimeout(timer);
    this.dispatchTimers.delete(jobId);
  }

  private clearTimers(): void {
    for (const timer of this.intakeTimers.values()) clearTimeout(timer);
    for (const timer of this.dispatchTimers.values()) clearTimeout(timer);
    this.intakeTimers.clear();
    this.dispatchTimers.clear();
  }
}
