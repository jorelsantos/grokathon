import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";

import { isServiceDate } from "../domain/dates.ts";
import { parseAssessment } from "../domain/intake.ts";
import { parseDispatchPlan } from "../domain/plan.ts";
import { assertNever, CANCEL_POLICY } from "../domain/types.ts";
import { parseDropTarget, parseIdempotencyKey, parseInquiry, parseProgressStep, parseReviewDecision } from "./parseRequest.ts";
import { customerJob, opsState } from "./serialize.ts";
import { Store, type StoreFailure, type StoreOptions } from "./store.ts";
import { DEFAULT_WEBHOOK_TIMEOUT_MS } from "./webhooks.ts";

export const DEFAULT_CALLBACK_WINDOW_MS = 180_000;

export type AppOverrides = Partial<StoreOptions> & { staticDir?: string | null; opsPasscode?: string };

function envUrl(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function envSecret(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function envCallbackWindow(): number {
  const raw = process.env.GROK_CALLBACK_WINDOW_MS?.trim();
  if (!raw) return DEFAULT_CALLBACK_WINDOW_MS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return DEFAULT_CALLBACK_WINDOW_MS;
  return value;
}

function sendFailure(res: Response, failure: StoreFailure): void {
  switch (failure.code) {
    case "not_found":
      res.status(404).json({ error: "We can't find that booking." });
      return;
    case "bad_token":
      res.status(401).json({ error: "That callback token does not match this job." });
      return;
    case "invalid":
      res.status(400).json({ error: failure.error });
      return;
    case "conflict":
      res.status(409).json({ error: failure.error });
      return;
    default:
      assertNever(failure);
  }
}

function wrap(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

function callbackToken(req: Request): string {
  return req.get("x-callback-token") ?? "";
}

function jobId(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function dispatchPlanFromBody(body: unknown): { ok: true; value: ReturnType<typeof parseDispatchPlan> } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body) || !("cleaner_ids" in body)) {
    return { ok: true, value: null };
  }
  const plan = parseDispatchPlan(body);
  if (!plan) {
    return { ok: false, error: "The dispatch plan needs a crew, a lead, supplies, and a 3 or 4 line route note." };
  }
  return { ok: true, value: plan };
}

function secretMatches(stored: string, provided: string): boolean {
  const left = Buffer.from(stored);
  const right = Buffer.from(provided);
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function createApp(overrides: AppOverrides = {}) {
  const { staticDir, opsPasscode, ...storeOverrides } = overrides;
  const passcode = () => {
    const value = opsPasscode !== undefined ? opsPasscode : process.env.OPS_PASSCODE;
    return value?.trim() ?? "";
  };
  const requireOps = (req: Request, res: Response, next: NextFunction) => {
    const expected = passcode();
    if (!expected) {
      next();
      return;
    }
    if (!secretMatches(expected, req.get("x-ops-passcode") ?? "")) {
      res.status(401).json({ error: "Enter the ops passcode." });
      return;
    }
    next();
  };
  const store = new Store({
    seedPath: path.resolve(process.cwd(), "data/sunday-demo.json"),
    now: () => new Date(),
    createId: () => `job_${crypto.randomBytes(4).toString("hex")}`,
    createToken: () => crypto.randomBytes(32).toString("hex"),
    intakeWebhookUrl: envUrl("INTAKE_WEBHOOK_URL"),
    dispatchWebhookUrl: envUrl("DISPATCH_WEBHOOK_URL"),
    intakeWebhookSecret: envSecret("INTAKE_WEBHOOK_SECRET"),
    dispatchWebhookSecret: envSecret("DISPATCH_WEBHOOK_SECRET"),
    publicBaseUrl: envUrl("PUBLIC_BASE_URL"),
    webhookTimeoutMs: DEFAULT_WEBHOOK_TIMEOUT_MS,
    callbackWindowMs: envCallbackWindow(),
    fetchImpl: globalThis.fetch,
    logger: (message) => {
      console.log(message);
    },
    ...storeOverrides,
  });

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "spiffy" });
  });

  const board = (date?: string) => {
    const state = store.getState();
    return opsState(state, date ?? state.serviceDate);
  };

  const requestedDate = (req: Request): { ok: true; value: string } | { ok: false; error: string } => {
    const raw = req.query.date;
    if (raw === undefined) return { ok: true, value: store.getState().serviceDate };
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== "string" || !isServiceDate(value)) return { ok: false, error: "Choose a service date." };
    return { ok: true, value };
  };

  app.get("/api/state", requireOps, (req, res) => {
    const date = requestedDate(req);
    if (!date.ok) {
      res.status(400).json({ error: date.error });
      return;
    }
    res.json(board(date.value));
  });

  app.get("/api/jobs/:id", (req, res) => {
    const job = store.job(jobId(req.params.id));
    if (!job) {
      sendFailure(res, { ok: false, code: "not_found" });
      return;
    }
    res.json({ job: customerJob(store.getState(), job) });
  });

  app.post(
    "/api/inquiries",
    wrap(async (req, res) => {
      const parsed = parseInquiry(req.body);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      const key = parseIdempotencyKey(req.get("idempotency-key"));
      if (!key.ok) {
        res.status(400).json({ error: key.error });
        return;
      }
      const job = await store.createInquiry(parsed.value, key.value);
      res.status(201).json({ job: customerJob(store.getState(), job) });
    }),
  );

  app.post(
    "/api/jobs/:id/quote",
    wrap(async (req, res) => {
      const assessment = parseAssessment(req.body);
      if (!assessment) {
        res.status(400).json({ error: "The intake result needs a guest count, known hazards, and known add-on suggestions." });
        return;
      }
      const result = store.applyQuote(jobId(req.params.id), callbackToken(req), assessment);
      if (!result.ok) {
        sendFailure(res, result);
        return;
      }
      res.json(board(result.value.serviceDate));
    }),
  );

  app.post(
    "/api/jobs/:id/confirm",
    wrap(async (req, res) => {
      const body = req.body as { acceptPolicy?: unknown } | undefined;
      if (body && body.acceptPolicy === false) {
        res.status(400).json({ error: CANCEL_POLICY });
        return;
      }
      const result = await store.confirm(jobId(req.params.id));
      if (!result.ok) {
        sendFailure(res, result);
        return;
      }
      res.json({ job: customerJob(store.getState(), result.value) });
    }),
  );

  app.post("/api/jobs/:id/dispatch", (req, res) => {
    const plan = dispatchPlanFromBody(req.body);
    if (!plan.ok) {
      res.status(400).json({ error: plan.error });
      return;
    }
    const result = store.dispatch(jobId(req.params.id), callbackToken(req), plan.value);
    if (!result.ok) {
      sendFailure(res, result);
      return;
    }
    res.json(board(result.value.serviceDate));
  });

  app.post("/api/jobs/:id/review", requireOps, (req, res) => {
    const decision = parseReviewDecision(req.body);
    if (!decision.ok) {
      res.status(400).json({ error: decision.error });
      return;
    }
    const result = store.review(jobId(req.params.id), decision.value);
    if (!result.ok) {
      sendFailure(res, result);
      return;
    }
    res.json(board(result.value.serviceDate));
  });

  app.post("/api/jobs/:id/simulate-drop", requireOps, (req, res) => {
    const target = parseDropTarget(req.body);
    if (!target.ok) {
      res.status(400).json({ error: target.error });
      return;
    }
    const result = store.drop(jobId(req.params.id), target.value);
    if (!result.ok) {
      sendFailure(res, result);
      return;
    }
    res.json(board(result.value.serviceDate));
  });

  app.post("/api/jobs/:id/progress", requireOps, (req, res) => {
    const step = parseProgressStep(req.body);
    if (!step.ok) {
      res.status(400).json({ error: step.error });
      return;
    }
    const result = store.progress(jobId(req.params.id), step.value);
    if (!result.ok) {
      sendFailure(res, result);
      return;
    }
    res.json(board(result.value.serviceDate));
  });

  app.post("/api/demo/reset", requireOps, (_req, res) => {
    store.reset();
    res.json(board());
  });

  app.get(["/crew", "/crew/"], (_req, res) => {
    res.redirect(302, "/ops");
  });

  const clientDir =
    staticDir === undefined ? path.resolve(process.cwd(), "dist/client") : staticDir;
  if (clientDir && fs.existsSync(path.join(clientDir, "index.html"))) {
    app.use(express.static(clientDir));
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      if (req.path.startsWith("/api")) {
        next();
        return;
      }
      res.sendFile(path.join(clientDir, "index.html"), (error) => {
        if (error) next();
      });
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = error instanceof Error ? error.message : "request failed";
    store.log(message);
    if (res.headersSent) return;
    res.status(500).json({ error: "Something went wrong on our side." });
  });

  return app;
}
