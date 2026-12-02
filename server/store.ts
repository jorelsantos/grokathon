import fs from "node:fs";
import { timingSafeEqual } from "node:crypto";

import { buildDemoState, parseSeed } from "../domain/demo.ts";
import { interpretIntake, parseAssessment, parseNote, type InterpretedIntake } from "../domain/intake.ts";
import { clockLabel, shortPlace } from "../domain/money.ts";
import {
  arrivalWindowFromPreferred,
  orderCrew,
  parseDispatchPlan,
  routeNote,
  supplyList,
} from "../domain/plan.ts";
import {
  isRosterId,
  type DemoState,
  type DispatchPlan,
  type IntakeAssessment,
  type Job,
  type RosterId,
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
  publicBaseUrl: string | null;
  webhookTimeoutMs: number;
  fetchImpl: typeof fetch;
  logger: (message: string) => void;
};

function tokenMatches(stored: string, provided: string): boolean {
  const left = Buffer.from(stored);
  const right = Buffer.from(provided);
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export class Store {
  private state: DemoState;
  private readonly intakeInflight = new Map<string, Promise<void>>();
  private readonly confirmInflight = new Map<string, Promise<StoreResult<Job>>>();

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
    this.intakeInflight.clear();
    this.confirmInflight.clear();
    this.state = this.freshState();
    return this.state;
  }

  job(id: string): Job | undefined {
    return this.state.jobs.find((item) => item.id === id);
  }

  async createInquiry(input: InquiryInput, idempotencyKey: string | null): Promise<Job> {
    if (idempotencyKey) {
      const existing = this.state.jobs.find((item) => item.idempotencyKey === idempotencyKey);
      if (existing) {
        const pending = this.intakeInflight.get(existing.id);
        if (pending) await pending;
        return this.mustJob(existing.id);
      }
    }
    const local = parseNote(input.note);
    const job = this.insertJob(input, local, idempotencyKey);
    if (!this.options.intakeWebhookUrl) return job;
    const pending = this.finishIntake(job, local);
    this.intakeInflight.set(job.id, pending);
    try {
      await pending;
    } finally {
      this.intakeInflight.delete(job.id);
    }
    return this.mustJob(job.id);
  }

  applyQuote(jobId: string, token: string, assessment: IntakeAssessment): StoreResult<Job> {
    const job = this.job(jobId);
    if (!job) return { ok: false, code: "not_found" };
    if (!tokenMatches(job.callbackToken, token)) return { ok: false, code: "bad_token" };
    if (job.dispatchLocked) return { ok: false, code: "conflict", error: "This job is already dispatched." };
    this.writeInterpretation(job, this.interpret(job, assessment, false), job.confirmed);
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
    if (!job.confirmed) return { ok: false, code: "conflict", error: "The customer has not confirmed this booking." };
    if (job.review.required && job.review.decision !== "approved") {
      return { ok: false, code: "conflict", error: "An operator has to approve this booking before dispatch." };
    }
    if (plan && !this.assignPlan(job, plan)) {
      return { ok: false, code: "conflict", error: "That crew is not free on Sunday." };
    }
    if (!this.crewFits(job)) {
      const fallback = this.builtInPlan(job);
      if (!fallback || !this.assignPlan(job, fallback)) {
        return { ok: false, code: "conflict", error: "Not enough cleaners are free on Sunday." };
      }
    }
    this.lock(job, "Crew dispatched.");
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
        return { ok: false, code: "conflict", error: "Not enough cleaners are free on Sunday." };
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
    if (!job.crewIds.includes(cleaner.id)) {
      const already = job.updates.some((update) => update.text.includes(`replaced ${cleaner.name}.`));
      if (already) return { ok: true, value: job };
      return { ok: false, code: "conflict", error: `${cleaner.name} is not on this crew.` };
    }
    const bench = this.state.cleaners.find((person) => person.sunday === "bench");
    if (!bench) return { ok: false, code: "conflict", error: "Nobody is free on the bench." };
    if (!job.leadId) return { ok: false, code: "conflict", error: "This crew has no lead." };
    const arrival = job.arrivalWindow;
    cleaner.sunday = "off";
    bench.sunday = "assigned";
    const nextCrew = job.crewIds.map((id) => (id === cleaner.id ? bench.id : id));
    const leadId = job.leadId === cleaner.id ? bench.id : job.leadId;
    job.crewIds = orderCrew(nextCrew, leadId);
    job.leadId = leadId;
    job.arrivalWindow = arrival;
    this.refreshPlan(job);
    this.addUpdate(job, `${bench.name} replaced ${cleaner.name}. Arrival window unchanged.`);
    return { ok: true, value: job };
  }

  private freshState(): DemoState {
    const raw = JSON.parse(fs.readFileSync(this.options.seedPath, "utf8")) as unknown;
    const parsed = parseSeed(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    return buildDemoState(parsed.seed, () => this.options.createToken());
  }

  private secrets(): string[] {
    return this.state.jobs.map((job) => job.callbackToken);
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
    const job: Job = {
      id: this.options.createId(),
      callbackToken: this.options.createToken(),
      idempotencyKey,
      createdAt: this.options.now().toISOString(),
      note: input.note,
      address: input.address,
      preferredWindow: input.preferredWindow,
      arrivalWindow,
      whenLabel: input.preferredWindow || this.state.serviceDateLabel,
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

  private async finishIntake(job: Job, local: IntakeAssessment): Promise<void> {
    const url = this.options.intakeWebhookUrl;
    if (!url) return;
    const result = await postJson({
      url,
      body: this.intakePayload(job),
      timeoutMs: this.options.webhookTimeoutMs,
      fetchImpl: this.options.fetchImpl,
      logger: (message) => this.log(message),
    });
    if (result.ok && result.status === 202) return;
    if (!result.ok || result.json === null) {
      this.writeInterpretation(job, this.interpret(job, local, true), false);
      return;
    }
    const assessment = parseAssessment(result.json);
    if (!assessment) {
      this.writeInterpretation(job, this.interpret(job, local, true), false);
      return;
    }
    this.writeInterpretation(job, this.interpret(job, assessment, false), false);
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
    if (!this.canLock(job) && !this.options.dispatchWebhookUrl) {
      job.confirmed = true;
      this.addUpdate(job, "Booking confirmed.");
      return { ok: true, value: job };
    }
    const resolved = await this.resolveDispatch(job);
    if (resolved.kind === "conflict") return { ok: false, code: "conflict", error: resolved.error };
    if (resolved.kind === "plan" && !this.assignPlan(job, resolved.plan)) {
      return { ok: false, code: "conflict", error: "Not enough cleaners are free on Sunday." };
    }
    job.confirmed = true;
    this.addUpdate(job, "Booking confirmed.");
    if (resolved.kind === "plan" && this.canLock(job)) this.lock(job, "Crew dispatched.");
    return { ok: true, value: job };
  }

  private async resolveDispatch(job: Job): Promise<
    { kind: "plan"; plan: DispatchPlan } | { kind: "accepted" } | { kind: "conflict"; error: string }
  > {
    const fallback = (): { kind: "plan"; plan: DispatchPlan } | { kind: "conflict"; error: string } => {
      const plan = this.builtInPlan(job);
      if (!plan) return { kind: "conflict", error: "Not enough cleaners are free on Sunday." };
      return { kind: "plan", plan };
    };
    const url = this.options.dispatchWebhookUrl;
    if (!url) return fallback();
    const result = await postJson({
      url,
      body: this.dispatchPayload(job),
      timeoutMs: this.options.webhookTimeoutMs,
      fetchImpl: this.options.fetchImpl,
      logger: (message) => this.log(message),
    });
    if (!result.ok) return fallback();
    if (result.status === 202) return { kind: "accepted" };
    if (result.json === null) return fallback();
    const plan = parseDispatchPlan(result.json);
    if (!plan) return fallback();
    return { kind: "plan", plan };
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
    const ids = this.state.cleaners.filter((person) => person.sunday === "bench").map((person) => person.id);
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
    const free = plan.cleanerIds.every((id) => {
      const person = this.cleaner(id);
      return person !== undefined && person.sunday === "bench";
    });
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

  private releaseCrew(job: Job): void {
    for (const id of job.crewIds) {
      const person = this.cleaner(id);
      if (person && person.sunday === "assigned") person.sunday = "bench";
    }
    job.crewIds = [];
    job.leadId = null;
  }

  private commitCrew(job: Job, ids: readonly RosterId[], leadId: RosterId): void {
    for (const id of ids) {
      const person = this.cleaner(id);
      if (person) person.sunday = "assigned";
    }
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
    if (job.dispatchLocked) return;
    job.dispatchLocked = true;
    this.addUpdate(job, text);
  }
}
