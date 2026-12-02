import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { buildDemoState, parseSeed } from "../domain/demo.ts";
import { createApp } from "../server/app.ts";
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
    expect(state.cleaners.find((cleaner) => cleaner.id === "priya")?.sunday).toBe("bench");
    expect(state.cleaners.find((cleaner) => cleaner.id === "devon")?.sunday).toBe("off");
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
    expect(leak(state.body)).toBe(false);

    const job = await request(app).get("/api/jobs/job_hill_st");
    expect(job.status).toBe(200);
    expect(job.body.job.quote.total).toBe("648");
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
    expect(created.body.job.guestTier).toBe("25-60");
    expect(created.body.job.quote.total).toBe("219");
    expect(created.body.job.bumpMessage).toBe("Your note mentioned 40 guests, so we quoted the 25-60 tier.");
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
    ]);
    expect(leak(confirmed.body, token)).toBe(false);

    const again = await request(app).post(`/api/jobs/${created.body.job.id}/confirm`).send({});
    expect(again.status).toBe(200);
    expect(again.body.job.updates).toHaveLength(2);

    const customer = await request(app).get(`/api/jobs/${created.body.job.id}`);
    expect(leak(customer.body, token)).toBe(false);
    const board = await request(app).get("/api/state");
    expect(leak(board.body, token)).toBe(false);
  });

  it("falls back locally when live intake does not answer, and that holds dispatch for review", async () => {
    expect(DEFAULT_WEBHOOK_TIMEOUT_MS).toBe(8000);
    const { app, logs } = appFor({ intakeWebhookUrl: "https://intake.test/hang", webhookTimeoutMs: 30 });
    const created = await request(app).post("/api/inquiries").send({
      note: "a small apartment party",
      homeSize: "apartment",
      guestTier: "<25",
    });
    expect(created.status).toBe(201);
    expect(created.body.job.quote.total).toBe("169");
    expect(created.body.job.reviewRequired).toBe(true);
    expect(created.body.job.reviewMessages.join(" ")).toContain("did not answer in time");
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
    const { app } = appFor({ dispatchWebhookUrl: "https://dispatch.test/dispatch-plan" });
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
});
