import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { ANCHOR_SERVICE_DATE, serviceDatesFrom } from "../domain/dates.ts";
import { buildDemoState, parseSeed } from "../domain/demo.ts";
import { crewPayCents } from "../domain/money.ts";
import { createApp, DEFAULT_CALLBACK_WINDOW_MS } from "../server/app.ts";
import { Store } from "../server/store.ts";
import { DEFAULT_WEBHOOK_TIMEOUT_MS } from "../server/webhooks.ts";

const seedPath = path.resolve(process.cwd(), "data/sunday-demo.json");

function appFor(overrides: Parameters<typeof createApp>[0] = {}) {
  const logs: string[] = [];
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const app = createApp({
    seedPath,
    now: () => new Date("2026-12-06T14:12:00.000Z"),
    createId: (() => {
      let n = 0;
      return () => `job_test_${++n}`;
    })(),
    createToken: (() => {
      let n = 0;
      return () => `token-test-${++n}-${"a".repeat(24)}`;
    })(),
    intakeWebhookUrl: null,
    dispatchWebhookUrl: null,
    publicBaseUrl: null,
    webhookTimeoutMs: 50,
    staticDir: null,
    logger: (message) => logs.push(message),
    fetchImpl: async (url, init) => {
      const href = String(url);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: href, body });
      if (href.includes("hang")) {
        await new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
      if (href.includes("intake-40")) {
        return new Response(
          JSON.stringify({
            guest_count: 40,
            guest_phrase: "40 guests",
            hazards: [],
            suggested_add_ons: [],
          }),
          { status: 200 },
        );
      }
      if (href.includes("dispatch-plan")) {
        return new Response(
          JSON.stringify({
            cleaner_ids: ["priya", "sam"],
            lead_id: "priya",
            arrival_window: "10:00–10:30 AM",
            supplies: ["Heavy trash bags", "Gloves", "All-purpose cleaner"],
            route_note: ["Arrive on time.", "No safety heads-up on the note.", "Bag trash and take it to the curb bins."],
          }),
          { status: 200 },
        );
      }
      if (href.includes("accepted")) return new Response("", { status: 202 });
      return new Response("nope", { status: 500 });
    },
    ...overrides,
  });
  return { app, logs, calls };
}

function leak(value: unknown, secret?: string): boolean {
  const json = JSON.stringify(value);
  if (json.includes("callback_token") || json.includes("callbackToken")) return true;
  if (secret && json.includes(secret)) return true;
  return false;
}

const hillNote =
  "Throwing a ~90-person house party on Hill St Saturday night. Need Sunday 10am cleanup and some broken glass by the patio.";

const bench = [
  { id: "priya", name: "Priya", role: "cleaner" },
  { id: "sam", name: "Sam", role: "cleaner" },
  { id: "marcus", name: "Marcus", role: "cleaner" },
];

type OpsJob = {
  id: string;
  status: string;
  guestTier: string;
  quote: { total: string };
  headsUp: string[];
  suggestedAddOns: string[];
  crew: { id: string; name: string }[];
  updates: { text: string }[];
  review: { required: boolean; reasons: string[]; decision: string };
  automation: { intake: string; dispatch: string };
};

async function waitForOpsJob(
  app: ReturnType<typeof createApp>,
  id: string,
  ready: (job: OpsJob) => boolean,
): Promise<OpsJob> {
  const deadline = Date.now() + 2000;
  let last = "missing";
  while (Date.now() < deadline) {
    const state = await request(app).get("/api/state");
    const job = (state.body.jobs as OpsJob[]).find((item) => item.id === id);
    if (job && ready(job)) return job;
    last = JSON.stringify(job?.automation ?? null);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`Job ${id} did not settle (${last}).`);
}

describe("sunday demo", () => {
  it("seeds the Hill St job and the ten-person roster", () => {
    const raw = JSON.parse(fs.readFileSync(seedPath, "utf8")) as unknown;
    const parsed = parseSeed(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const state = buildDemoState(parsed.seed, () => "seed-token-should-not-matter");
    const job = state.jobs[0];
    expect(job?.quote.totalCents).toBe(64800);
    expect(job?.quote.perCleanerCents).toBe(12960);
    expect(job?.quote.hourlyCents).toBe(2880);
    expect(job?.quote.durationMinutes).toBe(270);
    expect(job?.guestTier).toBe("60+");
    expect(job?.requestedGuestTier).toBe("25-60");
    expect(job?.crewIds).toEqual(["maya", "john", "dre"]);
    expect(job?.leadId).toBe("maya");
    expect(job?.arrivalWindow).toBe("10:00–10:30 AM");
    expect(job?.crewNote).toBe("Broken glass by patio");
    expect(job?.review.required).toBe(true);
    expect(state.cleaners.map((cleaner) => cleaner.name)).toEqual([
      "John",
      "Maya",
      "Dre",
      "Priya",
      "Sam",
      "Marcus",
      "Devon",
      "Elena",
      "Tessa",
      "Noah",
    ]);
    expect(parsed.seed.serviceDate).toBe(ANCHOR_SERVICE_DATE);
    expect(state.roster[ANCHOR_SERVICE_DATE]?.priya).toBe("bench");
    expect(state.roster[ANCHOR_SERVICE_DATE]?.devon).toBe("off");
    expect(job?.serviceDate).toBe(ANCHOR_SERVICE_DATE);
    expect(job?.progress).toBeNull();
    expect(job?.routeNote.length).toBeGreaterThanOrEqual(3);
    expect(job?.routeNote.length).toBeLessThanOrEqual(4);
  });
});

describe("http api", () => {
  it("serves health, the ops board, and a customer job with no callback token", async () => {
    const { app } = appFor();
    const health = await request(app).get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true, service: "spiffy" });

    const state = await request(app).get("/api/state");
    expect(state.status).toBe(200);
    expect(state.body.needsReview).toBe(1);
    expect(state.body.roster).toHaveLength(10);
    expect(state.body.jobs[0].quote.perCleaner).toBe("129.60");
    expect(state.body.jobs[0].quote.hourly).toBe("28.80");
    expect(state.body.jobs[0].quote.total).toBe("648");
    expect(state.body.jobs[0].automation).toEqual({ intake: "not_wired", dispatch: "not_wired" });
    expect(leak(state.body)).toBe(false);

    const job = await request(app).get("/api/jobs/job_hill_st");
    expect(job.status).toBe(200);
    expect(job.body.job.quote.total).toBe("648");
    expect(job.body.job.checkedByGrok).toBe(false);
    expect(job.body.job.intakeCheck).toBe("demo");
    expect(job.body.job.automation).toBeUndefined();
    expect(state.body.dates.map((day: { date: string }) => day.date)).toEqual(
      [...new Set([ANCHOR_SERVICE_DATE, ...serviceDatesFrom(new Date())])].sort(),
    );
    expect(state.body.dates).toHaveLength(14);
    expect(state.body.dates.some((day: { date: string }) => day.date === ANCHOR_SERVICE_DATE)).toBe(true);
    expect(job.body.job.cancelPolicy).toContain("Free cancellation up to 24 hours");
    expect(job.body.job.crew.find((person: { lead: boolean }) => person.lead).phone).toBe("(734) 555-0194");
    expect(JSON.stringify(job.body)).not.toContain("129.60");
    expect(JSON.stringify(job.body)).not.toContain("28.80");
    expect(leak(job.body)).toBe(false);
  });

  it("quotes from the note, confirms a small job, and strips the callback token", async () => {
    const { app, calls } = appFor({
      intakeWebhookUrl: "https://intake.test/intake-40",
      publicBaseUrl: "https://spiffy.test",
    });
    const created = await request(app).post("/api/inquiries").send({
      note: hillNote,
      homeSize: "apartment",
      guestTier: "<25",
      addOns: [],
      address: "100 State St, Ann Arbor",
      preferredWindow: "Sunday 10:00 AM",
      hasPhotos: true,
    });
    expect(created.status).toBe(201);
    expect(created.body.job.guestTier).toBe("60+");
    expect(created.body.job.quote.total).toBe("279");
    expect(created.body.job.bumpMessage).toBe("Your note mentioned about 90 guests, so we quoted the 60+ tier.");
    expect(created.body.job.checkedByGrok).toBe(false);
    expect(created.body.job.intakeCheck).toBe("waiting");
    expect(created.body.job.arrivalWindow).toBe("10:00–10:30 AM");
    expect(created.body.job.reviewRequired).toBe(false);
    expect(leak(created.body)).toBe(false);

    const webhook = calls[0]?.body;
    expect(webhook?.event).toBe("intake");
    const token = String(webhook?.callback_token);
    expect(token.length).toBeGreaterThan(8);
    expect(webhook?.callback_url).toBe(`https://spiffy.test/api/jobs/${created.body.job.id}/quote`);
    expect(leak(created.body, token)).toBe(false);

    const missing = await request(app).post(`/api/jobs/${created.body.job.id}/quote`).send({
      guest_count: 12,
      guest_phrase: "12 guests",
      hazards: ["broken_glass"],
      suggested_add_ons: [],
    });
    expect(missing.status).toBe(401);

    const wrong = await request(app)
      .post(`/api/jobs/${created.body.job.id}/quote`)
      .set("X-Callback-Token", "not-the-token")
      .send({ guest_count: 12, guest_phrase: "12 guests", hazards: [], suggested_add_ons: [] });
    expect(wrong.status).toBe(401);
    expect(leak(wrong.body, token)).toBe(false);

    const quoted = await request(app)
      .post(`/api/jobs/${created.body.job.id}/quote`)
      .set("X-Callback-Token", token)
      .send({ guest_count: 12, guest_phrase: "12 guests", hazards: ["broken_glass"], suggested_add_ons: ["dishes_kitchen"] });
    expect(quoted.status).toBe(200);
    expect(leak(quoted.body, token)).toBe(false);
    const updated = quoted.body.jobs.find((item: { id: string }) => item.id === created.body.job.id);
    expect(updated.guestTier).toBe("<25");
    expect(updated.quote.total).toBe("169");
    expect(updated.headsUp).toEqual(["broken_glass"]);
    expect(updated.suggestedAddOns).toEqual(["dishes_kitchen"]);

    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({ acceptPolicy: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.job.status).toBe("dispatched");
    expect(confirmed.body.job.crew.map((person: { id: string }) => person.id)).toEqual(["priya"]);
    expect(confirmed.body.job.updates.map((update: { text: string }) => update.text)).toEqual([
      "Crew dispatched.",
      "Booking confirmed.",
      "Grok Bot checked the note.",
    ]);
    expect(confirmed.body.job.checkedByGrok).toBe(true);
    expect(leak(confirmed.body, token)).toBe(false);

    const again = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(again.status).toBe(200);
    expect(again.body.job.updates).toHaveLength(3);

    const customer = await request(app).get(`/api/jobs/${created.body.job.id}`);
    expect(leak(customer.body, token)).toBe(false);
    const board = await request(app).get("/api/state");
    expect(leak(board.body, token)).toBe(false);
  });

  it("falls back locally when live intake does not answer, and that holds dispatch for review", async () => {
    expect(DEFAULT_WEBHOOK_TIMEOUT_MS).toBe(8000);
    expect(DEFAULT_CALLBACK_WINDOW_MS).toBe(180000);
    const { app, logs } = appFor({ intakeWebhookUrl: "https://intake.test/hang", webhookTimeoutMs: 30 });
    const created = await request(app).post("/api/inquiries").send({
      note: "a small apartment party",
      homeSize: "apartment",
      guestTier: "<25",
    });
    expect(created.status).toBe(201);
    expect(created.body.job.quote.total).toBe("169");
    expect(created.body.job.reviewRequired).toBe(false);
    expect(created.body.job.checkedByGrok).toBe(false);
    const settled = await waitForOpsJob(app, created.body.job.id, (job) => job.automation.intake === "local_fallback");
    expect(settled.quote.total).toBe("169");
    expect(settled.review.required).toBe(true);
    expect(settled.review.reasons).toContain("intake_timeout");
    expect(logs.join("\n")).toContain("Webhook did not answer in time.");
    expect(leak(created.body)).toBe(false);
    expect(logs.join("\n")).not.toContain("callback_token");
  });

  it("keeps a large home in review until an operator approves dispatch", async () => {
    const { app, calls } = appFor({ intakeWebhookUrl: "https://intake.test/for-token" });
    const created = await request(app).post("/api/inquiries").send({
      note: "small gathering",
      homeSize: "large_frat",
      guestTier: "<25",
      preferredWindow: "Sunday 10:00 AM",
    });
    expect(created.status).toBe(201);
    expect(created.body.job.quote.total).toBe("379");
    expect(created.body.job.reviewRequired).toBe(true);
    const token = String(calls[0]?.body.callback_token);

    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.job.status).toBe("needs_review");
    expect(confirmed.body.job.crew).toEqual([]);

    const blocked = await request(app)
      .post(`/api/jobs/${created.body.job.id}/dispatch`)
      .set("X-Callback-Token", token)
      .send({});
    expect(blocked.status).toBe(409);

    const approved = await request(app).post(`/api/jobs/${created.body.job.id}/review`).send({ decision: "approve" });
    expect(approved.status).toBe(200);
    expect(approved.body.needsReview).toBe(1);
    const job = approved.body.jobs.find((item: { id: string }) => item.id === created.body.job.id);
    expect(job.status).toBe("dispatched");
    expect(job.crew.map((person: { id: string }) => person.id)).toEqual(["priya", "sam"]);
    expect(leak(approved.body, token)).toBe(false);

    const locked = await request(app)
      .post(`/api/jobs/${created.body.job.id}/dispatch`)
      .set("X-Callback-Token", token)
      .send({});
    expect(locked.status).toBe(200);
    const after = locked.body.jobs.find((item: { id: string }) => item.id === created.body.job.id);
    expect(after.updates.filter((update: { text: string }) => update.text === "Crew dispatched.")).toHaveLength(0);
  });

  it("keeps a live dispatcher's crew on a booking that still needs review", async () => {
    const { app } = appFor({ dispatchWebhookUrl: "https://dispatch.test/dispatch-plan" });
    const created = await request(app).post("/api/inquiries").send({
      note: "small gathering",
      homeSize: "large_frat",
      guestTier: "<25",
      preferredWindow: "Sunday 10:00 AM",
    });
    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.job.status).toBe("needs_review");
    expect(confirmed.body.job.crew.map((person: { id: string }) => person.id)).toEqual(["priya", "sam"]);
  });

  it("backfills Priya when John drops and reset restores Sunday", async () => {
    const { app } = appFor();
    const before = await request(app).get("/api/jobs/job_hill_st");
    const arrival = before.body.job.arrivalWindow;

    const dropped = await request(app).post("/api/jobs/job_hill_st/simulate-drop").send({ cleanerId: "john" });
    expect(dropped.status).toBe(200);
    const job = dropped.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(job.crew.map((person: { id: string }) => person.id)).toEqual(["maya", "dre", "priya"]);
    expect(job.arrivalWindow).toBe(arrival);
    expect(job.updates[0].text).toBe("Priya replaced John. Arrival window unchanged.");
    expect(dropped.body.roster.find((person: { id: string }) => person.id === "john").sunday).toBe("off");
    expect(dropped.body.roster.find((person: { id: string }) => person.id === "priya").sunday).toBe("assigned");
    expect(dropped.body.roster.find((person: { id: string }) => person.id === "sam").sunday).toBe("bench");
    expect(leak(dropped.body)).toBe(false);

    const second = await request(app).post("/api/jobs/job_hill_st/simulate-drop").send({ name: "John" });
    expect(second.status).toBe(200);
    const still = second.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(still.crew.map((person: { id: string }) => person.id)).toEqual(["maya", "dre", "priya"]);
    expect(second.body.roster.find((person: { id: string }) => person.id === "sam").sunday).toBe("bench");

    const reset = await request(app).post("/api/demo/reset").send({});
    expect(reset.status).toBe(200);
    const restored = reset.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(restored.crew.map((person: { id: string }) => person.id)).toEqual(["maya", "john", "dre"]);
    expect(restored.quote.total).toBe("648");
    expect(restored.arrivalWindow).toBe("10:00–10:30 AM");
    expect(reset.body.roster.find((person: { id: string }) => person.id === "priya").sunday).toBe("bench");
    expect(reset.body.roster.find((person: { id: string }) => person.id === "john").sunday).toBe("assigned");
    expect(reset.body.needsReview).toBe(1);
    expect(reset.body.jobs).toHaveLength(1);
    expect(leak(reset.body)).toBe(false);
  });

  it("uses a dispatch webhook plan when one comes back", async () => {
    const { app, calls } = appFor({ dispatchWebhookUrl: "https://dispatch.test/dispatch-plan" });
    const created = await request(app).post("/api/inquiries").send({
      note: "40 friends",
      homeSize: "house",
      guestTier: "25-60",
      preferredWindow: "Sunday 10:00 AM",
    });
    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.job.status).toBe("dispatched");
    expect(confirmed.body.job.crew.map((person: { name: string }) => person.name)).toEqual(["Priya", "Sam"]);
    expect(calls[0]?.body.available_cleaners).toEqual(bench);
  });

  it("reuses an idempotency key", async () => {
    const { app } = appFor();
    const first = await request(app).post("/api/inquiries").set("Idempotency-Key", "party-1").send({
      note: "20 friends",
      homeSize: "apartment",
      guestTier: "<25",
    });
    const second = await request(app).post("/api/inquiries").set("Idempotency-Key", "party-1").send({
      note: "20 friends",
      homeSize: "apartment",
      guestTier: "<25",
    });
    expect(second.body.job.id).toBe(first.body.job.id);
    const state = await request(app).get("/api/state");
    expect(state.body.jobs.filter((job: { id: string }) => job.id === first.body.job.id)).toHaveLength(1);
  });

  it("sends the intake bearer token and strips it from logs", async () => {
    const secret = "intake-secret-123456";
    const seen: string[] = [];
    const { app } = appFor({
      intakeWebhookUrl: "https://intake.test/intake-40",
      intakeWebhookSecret: secret,
      fetchImpl: async (_url, init) => {
        seen.push(new Headers(init?.headers).get("authorization") ?? "");
        return new Response(
          JSON.stringify({ guest_count: 10, guest_phrase: "10 guests", hazards: [], suggested_add_ons: [] }),
          { status: 200 },
        );
      },
    });
    const created = await request(app).post("/api/inquiries").send({
      note: "10 friends",
      homeSize: "apartment",
      guestTier: "<25",
    });
    expect(created.status).toBe(201);
    expect(seen).toEqual([`Bearer ${secret}`]);

    const logs: string[] = [];
    const store = new Store({
      seedPath,
      now: () => new Date("2026-12-06T14:12:00.000Z"),
      createId: () => "job_redact",
      createToken: () => "token-redact-aaaaaaaaaaaaaaaa",
      intakeWebhookUrl: null,
      dispatchWebhookUrl: null,
      intakeWebhookSecret: secret,
      dispatchWebhookSecret: "dispatch-secret-123456",
      publicBaseUrl: null,
      webhookTimeoutMs: 50,
      callbackWindowMs: 50,
      fetchImpl: async () => new Response(null, { status: 204 }),
      logger: (message) => logs.push(message),
    });
    store.log(`saw ${secret} and dispatch-secret-123456`);
    expect(logs).toEqual(["saw [redacted] and [redacted]"]);
    store.dispose();
  });

  it("keeps waiting after a non-quote 200 and applies the quote callback", async () => {
    const { app, calls } = appFor({
      intakeWebhookUrl: "https://intake.test/accepted-json",
      callbackWindowMs: 5000,
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    const created = await request(app).post("/api/inquiries").send({
      note: "a small apartment party",
      homeSize: "apartment",
      guestTier: "<25",
    });
    expect(created.body.job.quote.total).toBe("169");
    expect(created.body.job.checkedByGrok).toBe(false);
    const waiting = await waitForOpsJob(app, created.body.job.id, (job) => job.automation.intake === "waiting");
    expect(waiting.quote.total).toBe("169");
    const token = String(calls[0]?.body.callback_token);
    const quoted = await request(app)
      .post(`/api/jobs/${created.body.job.id}/quote`)
      .set("X-Callback-Token", token)
      .send({ guest_count: 40, guest_phrase: "40 guests", hazards: [], suggested_add_ons: [] });
    expect(quoted.status).toBe(200);
    const job = (quoted.body.jobs as OpsJob[]).find((item) => item.id === created.body.job.id);
    expect(job?.automation.intake).toBe("grok");
    expect(job?.quote.total).toBe("219");
    expect(job?.updates.map((update) => update.text)).toContain("Grok Bot checked the note.");
    const customer = await request(app).get(`/api/jobs/${created.body.job.id}`);
    expect(customer.body.job.checkedByGrok).toBe(true);
    expect(customer.body.job.intakeCheck).toBe("checked");
    expect(customer.body.job.automation).toBeUndefined();
    expect(leak(customer.body, token)).toBe(false);
  });

  it("uses the local quote when the intake callback misses the window", async () => {
    const { app } = appFor({
      intakeWebhookUrl: "https://intake.test/accepted",
      callbackWindowMs: 30,
    });
    const created = await request(app).post("/api/inquiries").send({
      note: "a small apartment party",
      homeSize: "apartment",
      guestTier: "<25",
    });
    const settled = await waitForOpsJob(app, created.body.job.id, (job) => job.automation.intake === "local_fallback");
    expect(settled.quote.total).toBe("169");
    expect(settled.review.reasons).toContain("intake_timeout");
    expect(settled.updates.map((update) => update.text)).toContain("Grok Bot did not reply in time; local rules used.");
    const customer = await request(app).get(`/api/jobs/${created.body.job.id}`);
    expect(customer.body.job.checkedByGrok).toBe(false);
    expect(customer.body.job.reviewMessages.join(" ")).toContain("did not answer in time");
  });

  it("falls back as soon as the intake webhook fails", async () => {
    const { app } = appFor({
      intakeWebhookUrl: "https://intake.test/nope",
      callbackWindowMs: 5000,
    });
    const created = await request(app).post("/api/inquiries").send({
      note: "a small apartment party",
      homeSize: "apartment",
      guestTier: "<25",
    });
    const settled = await waitForOpsJob(app, created.body.job.id, (job) => job.automation.intake === "local_fallback");
    expect(settled.review.reasons).toEqual(["intake_timeout"]);
    expect(settled.updates.map((update) => update.text)).not.toContain("Grok Bot did not reply in time; local rules used.");
    expect(settled.quote.total).toBe("169");
  });

  it("does not let a late quote change a confirmed price", async () => {
    const { app, calls } = appFor({
      intakeWebhookUrl: "https://intake.test/accepted",
      callbackWindowMs: 5000,
    });
    const created = await request(app).post("/api/inquiries").send({
      note: "small gathering",
      homeSize: "large_frat",
      guestTier: "<25",
      preferredWindow: "Sunday 10:00 AM",
    });
    expect(created.body.job.quote.total).toBe("379");
    const token = String(calls[0]?.body.callback_token);
    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.body.job.status).toBe("needs_review");
    const quoted = await request(app)
      .post(`/api/jobs/${created.body.job.id}/quote`)
      .set("X-Callback-Token", token)
      .send({
        guest_count: 90,
        guest_phrase: "about 90 guests",
        hazards: ["broken_glass"],
        suggested_add_ons: [],
      });
    expect(quoted.status).toBe(200);
    const job = (quoted.body.jobs as OpsJob[]).find((item) => item.id === created.body.job.id);
    expect(job?.quote.total).toBe("379");
    expect(job?.headsUp).toEqual(["broken_glass"]);
    expect(job?.automation.intake).toBe("grok");
    expect(job?.guestTier).toBe("<25");
    expect(job?.updates.map((update) => update.text)).toContain("Grok Bot checked the note.");
  });

  it("assigns the crew from a later dispatch callback and ignores a repeat", async () => {
    const secret = "dispatch-secret-123456";
    const headers: string[] = [];
    const { app, calls } = appFor({
      dispatchWebhookUrl: "https://dispatch.test/accepted-json",
      dispatchWebhookSecret: secret,
      callbackWindowMs: 5000,
      fetchImpl: async (url, init) => {
        headers.push(new Headers(init?.headers).get("authorization") ?? "");
        calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    const created = await request(app).post("/api/inquiries").send({
      note: "Dinner for 15 guests",
      homeSize: "apartment",
      guestTier: "<25",
      preferredWindow: "Sunday 11:00 AM",
    });
    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.job.status).toBe("confirmed");
    expect(confirmed.body.job.crew).toEqual([]);
    expect(confirmed.body.job.checkedByGrok).toBe(false);
    expect(headers).toEqual([`Bearer ${secret}`]);
    expect(calls[0]?.body.available_cleaners).toEqual(bench);
    const token = String(calls[0]?.body.callback_token);
    const waiting = await waitForOpsJob(app, created.body.job.id, (job) => job.automation.dispatch === "waiting");
    expect(waiting.crew).toEqual([]);

    const plan = {
      cleaner_ids: ["priya"],
      lead_id: "priya",
      arrival_window: "11:00–11:30 AM",
      supplies: ["Heavy trash bags", "Gloves", "All-purpose cleaner"],
      route_note: ["Arrive on time.", "No safety heads-up on the note.", "Bag trash and take it to the curb bins."],
    };
    const dispatched = await request(app)
      .post(`/api/jobs/${created.body.job.id}/dispatch`)
      .set("X-Callback-Token", token)
      .send(plan);
    expect(dispatched.status).toBe(200);
    const job = (dispatched.body.jobs as OpsJob[]).find((item) => item.id === created.body.job.id);
    expect(job?.automation.dispatch).toBe("grok");
    expect(job?.status).toBe("dispatched");
    expect(job?.crew.map((person) => person.id)).toEqual(["priya"]);
    expect(job?.updates.map((update) => update.text)).toContain("Grok Bot assigned the crew.");
    const updateCount = job?.updates.length ?? 0;

    const again = await request(app)
      .post(`/api/jobs/${created.body.job.id}/dispatch`)
      .set("X-Callback-Token", token)
      .send({ ...plan, cleaner_ids: ["sam"], lead_id: "sam" });
    expect(again.status).toBe(200);
    const same = (again.body.jobs as OpsJob[]).find((item) => item.id === created.body.job.id);
    expect(same?.crew.map((person) => person.id)).toEqual(["priya"]);
    expect(same?.automation.dispatch).toBe("grok");
    expect(same?.updates).toHaveLength(updateCount);
    const customer = await request(app).get(`/api/jobs/${created.body.job.id}`);
    expect(customer.body.job.checkedByGrok).toBe(true);
    expect(JSON.stringify(customer.body)).not.toContain(secret);
    expect(leak(customer.body, token)).toBe(false);
  });

  it("walks a dispatched job to on the way and done, then returns that crew to the bench", async () => {
    const { app } = appFor();
    const approved = await request(app).post("/api/jobs/job_hill_st/review").send({ decision: "approve" });
    expect(approved.status).toBe(200);
    const early = await request(app).post("/api/jobs/job_hill_st/progress").send({ step: "later" });
    expect(early.status).toBe(400);

    const moving = await request(app).post("/api/jobs/job_hill_st/progress").send({ step: "on_the_way" });
    expect(moving.status).toBe(200);
    const job = moving.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(job.status).toBe("on_the_way");
    expect(job.updates[0].text).toBe("Crew is on the way.");
    expect(moving.body.roster.find((person: { id: string }) => person.id === "maya").sunday).toBe("assigned");

    const repeat = await request(app).post("/api/jobs/job_hill_st/progress").send({ step: "on_the_way" });
    expect(repeat.status).toBe(200);
    const still = repeat.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(still.updates.filter((update: { text: string }) => update.text === "Crew is on the way.")).toHaveLength(1);

    const done = await request(app).post("/api/jobs/job_hill_st/progress").send({ step: "done" });
    expect(done.status).toBe(200);
    const finished = done.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(finished.status).toBe("done");
    expect(finished.updates[0].text).toBe("Cleanup complete.");
    expect(finished.payout.crewCents).toBe(crewPayCents(finished.quote.totalCents));
    expect(finished.payout.perCleanerCents).toBe(Math.round(finished.payout.crewCents / finished.quote.cleanerCount));
    for (const id of ["maya", "john", "dre"]) {
      expect(done.body.roster.find((person: { id: string }) => person.id === id).sunday).toBe("bench");
    }
    expect(done.body.roster.find((person: { id: string }) => person.id === "devon").sunday).toBe("off");
    const customer = await request(app).get("/api/jobs/job_hill_st");
    expect(customer.body.job.status).toBe("done");
    expect(JSON.stringify(customer.body)).not.toContain("payout");
    expect(JSON.stringify(customer.body)).not.toContain("129.60");

    const twice = await request(app).post("/api/jobs/job_hill_st/progress").send({ step: "done" });
    expect(twice.status).toBe(200);
    const same = twice.body.jobs.find((item: { id: string }) => item.id === "job_hill_st");
    expect(same.updates.filter((update: { text: string }) => update.text === "Cleanup complete.")).toHaveLength(1);
    expect(twice.body.roster.find((person: { id: string }) => person.id === "maya").sunday).toBe("bench");
    const backward = await request(app).post("/api/jobs/job_hill_st/progress").send({ step: "on_the_way" });
    expect(backward.status).toBe(409);
  });

  it("keeps 1:00 PM as a 30 minute window and redirects the old crew page", async () => {
    const { app } = appFor();
    const created = await request(app).post("/api/inquiries").send({
      note: "Dinner for 15 guests in a small apartment.",
      homeSize: "apartment",
      guestTier: "<25",
      address: "712 Oakland Ave",
      preferredWindow: "1:00 PM",
      serviceDate: "2026-12-06",
    });
    expect(created.status).toBe(201);
    expect(created.body.job.arrivalWindow).toBe("1:00–1:30 PM");
    expect(created.body.job.address).toBe("712 Oakland Ave");
    expect(created.body.job.intakeCheck).toBe("demo");
    expect(created.body.job.automation).toBeUndefined();
    const crew = await request(app).get("/crew");
    expect(crew.status).toBe(302);
    expect(crew.headers.location).toBe("/ops");
  });

  it("books another date without taking cleaners off the Sunday bench", async () => {
    const { app } = appFor();
    const before = await request(app).get("/api/state");
    const created = await request(app)
      .post("/api/inquiries")
      .send({
        note: "Dinner for 15 guests in a small apartment. The living room needs a reset.",
        homeSize: "apartment",
        guestTier: "<25",
        address: "42 Packard St, Ann Arbor",
        preferredWindow: "11:00 AM",
        serviceDate: "2026-12-07",
      });
    expect(created.status).toBe(201);
    expect(created.body.job.serviceDate).toBe("2026-12-07");
    expect(created.body.job.serviceDateLabel).toBe("Monday, Dec 7");
    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.job.status).toBe("dispatched");

    const sunday = await request(app).get("/api/state");
    expect(sunday.body.serviceDate).toBe("2026-12-06");
    expect(sunday.body.roster).toEqual(before.body.roster);
    expect(sunday.body.jobs.map((job: { id: string }) => job.id)).toEqual(["job_hill_st"]);
    expect(sunday.body.roster.find((person: { id: string }) => person.id === "devon").sunday).toBe("off");

    const monday = await request(app).get("/api/state?date=2026-12-07");
    expect(monday.status).toBe(200);
    expect(monday.body.jobs).toHaveLength(1);
    expect(monday.body.jobs[0].address).toContain("Packard");
    const assigned = monday.body.roster.filter((person: { sunday: string }) => person.sunday === "assigned");
    expect(assigned).toHaveLength(1);
    expect(monday.body.roster.find((person: { id: string }) => person.id === "devon").sunday).toBe("bench");
    expect(monday.body.roster.filter((person: { sunday: string }) => person.sunday === "off")).toHaveLength(0);
  });

  it("requires the ops passcode only on ops routes when OPS_PASSCODE is set", async () => {
    const passcode = `ops-${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
    const { app } = appFor({ opsPasscode: passcode });
    const guarded = [
      () => request(app).get("/api/state"),
      () => request(app).post("/api/jobs/job_hill_st/review").send({ decision: "approve" }),
      () => request(app).post("/api/jobs/job_hill_st/simulate-drop").send({ cleanerId: "john" }),
      () => request(app).post("/api/jobs/job_hill_st/progress").send({ step: "on_the_way" }),
      () => request(app).post("/api/demo/reset").send({}),
    ];
    for (const call of guarded) {
      const blocked = await call();
      expect(blocked.status).toBe(401);
      expect(JSON.stringify(blocked.body)).not.toContain(passcode);
    }
    const wrong = await request(app).get("/api/state").set("X-Ops-Passcode", `${passcode}x`);
    expect(wrong.status).toBe(401);

    const health = await request(app).get("/api/health");
    expect(health.status).toBe(200);
    const job = await request(app).get("/api/jobs/job_hill_st");
    expect(job.status).toBe(200);
    const created = await request(app).post("/api/inquiries").send({
      note: "Dinner for 15 guests in a small apartment.",
      homeSize: "apartment",
      guestTier: "<25",
      address: "42 Packard St, Ann Arbor",
      preferredWindow: "11:00 AM",
    });
    expect(created.status).toBe(201);
    const confirmed = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(confirmed.status).toBe(200);

    const opened = await request(app).get("/api/state").set("X-Ops-Passcode", passcode);
    expect(opened.status).toBe(200);
    expect(opened.body.roster).toHaveLength(10);
    const reset = await request(app).post("/api/demo/reset").set("X-Ops-Passcode", passcode).send({});
    expect(reset.status).toBe(200);
    expect(reset.body.jobs).toHaveLength(1);
  });
});
