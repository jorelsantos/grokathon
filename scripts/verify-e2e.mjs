import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const port = 4196;
const base = `http://127.0.0.1:${port}`;
const portB = 4197;
const baseB = `http://127.0.0.1:${portB}`;
const stubPort = 4198;
const anchorDate = "2026-12-06";
const artifacts = "/opt/cursor/artifacts";
const sampleNote =
  "House party for about 90 guests at the Hill Street frat. The kitchen is full of dishes, and there is broken glass by the patio.";
const apartmentNote = "Dinner for 15 guests in a small apartment. The living room needs a reset Sunday morning.";
const payWords = ["129.60", "388.80", "101.40", "28.80", "perCleaner", "crewPay"];
const tokenWords = ["callback_token", "callbackToken"];
const codePattern = /\b(D4|R1|C19|O4|WF1|WF2)\b/;

if (!fs.existsSync("dist/server.js") || !fs.existsSync("dist/client/index.html")) {
  console.error("Build first: npm run build");
  process.exit(1);
}

const server = spawn("node", ["dist/server.js"], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    INTAKE_WEBHOOK_URL: "",
    DISPATCH_WEBHOOK_URL: "",
    PUBLIC_BASE_URL: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
let serverBLog = "";
server.stdout.on("data", (chunk) => {
  serverLog += chunk.toString();
});
server.stderr.on("data", (chunk) => {
  serverLog += chunk.toString();
});

const consoleErrors = [];
const httpErrors = [];
const bodies = [];
let browser;

function fail(message) {
  console.error(message);
  if (serverLog) console.error(serverLog);
  if (serverBLog) console.error(serverBLog);
  process.exitCode = 1;
  throw new Error(message);
}

async function waitForHealth() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) {
        const body = await response.json();
        if (body.ok === true && body.service === "spiffy") return;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  fail("The production server did not answer /api/health.");
}

async function assertDocument(path) {
  const response = await fetch(`${base}${path}`);
  const text = await response.text();
  const type = response.headers.get("content-type") ?? "";
  if (response.status !== 200) fail(`${path} returned ${response.status}.`);
  if (!type.includes("text/html")) fail(`${path} returned ${type}.`);
  if (!text.includes('id="root"')) fail(`${path} did not serve the app.`);
}

async function assertClean(page, label, allowPay) {
  const text = await page.locator("body").innerText();
  for (const word of tokenWords) {
    if (text.includes(word)) fail(`${label} showed ${word}.`);
  }
  if (codePattern.test(text)) fail(`${label} showed an internal code.`);
  if (!allowPay) {
    for (const word of payWords) {
      if (text.includes(word)) fail(`${label} showed ${word}.`);
    }
  }
}

async function assertFits(page, label) {
  const result = await page.evaluate(() => {
    const view = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const controls = [];
    for (const el of document.querySelectorAll(".send, .btn.sm")) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      const past = rect.right > view + 1 || rect.left < -1;
      const clipped = el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2;
      if (past || clipped) controls.push((el.innerText || "").replace(/\s+/g, " ").trim());
    }
    return { view, scrollWidth, controls };
  });
  if (result.scrollWidth > result.view + 1) {
    fail(`${label} is ${result.scrollWidth - result.view}px wider than the screen.`);
  }
  if (result.controls.length > 0) fail(`${label} clips ${result.controls.join(", ")}.`);
}

async function dollarsDuring(page, action) {
  await action();
  const seen = [];
  const end = Date.now() + 700;
  while (Date.now() < end) {
    seen.push(await page.locator(".total").getAttribute("aria-label"));
    await page.waitForTimeout(20);
  }
  return seen
    .map((sample) => Number((String(sample).match(/\$(\d+)/) ?? [])[1]))
    .filter((value) => Number.isFinite(value));
}

async function settle(page) {
  await page.evaluate(() =>
    Promise.all([
      document.fonts.ready,
      ...document.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
    ]),
  );
}

async function resetDemo() {
  const response = await fetch(`${base}/api/demo/reset`, { method: "POST" });
  if (!response.ok) fail(`Reset demo returned ${response.status}.`);
}

function detroitISO(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Detroit",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function addIsoDays(iso, days) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dateLabel(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(new Date(`${iso}T12:00:00Z`));
}

function upcomingLabels() {
  const start = detroitISO();
  return Array.from({ length: 14 }, (_, index) => dateLabel(addIsoDays(start, index)));
}

async function pickOption(page, name, label) {
  const combobox = page.getByRole("combobox", { name });
  await combobox.click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

async function optionLabels(page, name) {
  const combobox = page.getByRole("combobox", { name });
  await combobox.click();
  const labels = await page.getByRole("option").allTextContents();
  await combobox.press("Escape");
  return labels;
}

async function chooseServiceDate(page, label) {
  await pickOption(page, "Service date", label);
}

async function readJson(response) {
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function postJson(url, body, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { response, body: await readJson(response) };
}

async function assertDatesAndProgress() {
  await resetDemo();
  const before = await readJson(await fetch(`${base}/api/state`));
  const created = await postJson(`${base}/api/inquiries`, {
    note: apartmentNote,
    homeSize: "apartment",
    guestTier: "<25",
    address: "9 Other St, Ann Arbor",
    preferredWindow: "9:00 AM",
    serviceDate: "2026-12-08",
  });
  if (created.response.status !== 201) fail(`Dec 8 inquiry returned ${created.response.status}.`);
  const confirmed = await postJson(`${base}/api/jobs/${created.body.job.id}/confirm`, {});
  if (confirmed.response.status !== 200 || confirmed.body.job.status !== "dispatched") {
    fail(`Dec 8 confirm returned ${confirmed.response.status} ${confirmed.body?.job?.status ?? ""}.`);
  }
  const sunday = await readJson(await fetch(`${base}/api/state`));
  if (JSON.stringify(sunday.roster) !== JSON.stringify(before.roster)) fail("A Dec 8 booking changed the Dec 6 bench.");
  if (sunday.jobs.length !== 1 || sunday.jobs[0].id !== "job_hill_st") fail("Dec 6 gained a job from another date.");
  const other = await readJson(await fetch(`${base}/api/state?date=2026-12-08`));
  if (other.jobs.length !== 1) fail("Dec 8 did not show the new job.");
  const devon = other.roster.find((person) => person.id === "devon");
  if (devon?.sunday !== "bench") fail(`Devon was ${devon?.sunday} on Dec 8.`);
  if (other.roster.some((person) => person.sunday === "off")) fail("Dec 8 kept someone off.");

  await resetDemo();
  const approved = await postJson(`${base}/api/jobs/job_hill_st/review`, { decision: "approve" });
  if (approved.response.status !== 200) fail(`Approve returned ${approved.response.status}.`);
  const moving = await postJson(`${base}/api/jobs/job_hill_st/progress`, { step: "on_the_way" });
  if (moving.response.status !== 200) fail(`On the way returned ${moving.response.status}.`);
  const movingJob = moving.body.jobs.find((job) => job.id === "job_hill_st");
  if (movingJob?.status !== "on_the_way" || movingJob.updates[0]?.text !== "Crew is on the way.") {
    fail("On the way did not record the crew update.");
  }
  const done = await postJson(`${base}/api/jobs/job_hill_st/progress`, { step: "done" });
  if (done.response.status !== 200) fail(`Done returned ${done.response.status}.`);
  const doneJob = done.body.jobs.find((job) => job.id === "job_hill_st");
  if (doneJob?.updates[0]?.text !== "Cleanup complete.") fail("Done did not record cleanup.");
  if (!doneJob?.payout || doneJob.payout.crewCents !== Math.round((doneJob.quote.totalCents * 60) / 100)) {
    fail("Done did not record the 60 percent crew split.");
  }
  for (const id of ["maya", "john", "dre"]) {
    const person = done.body.roster.find((row) => row.id === id);
    if (person?.sunday !== "bench") fail(`${id} did not return to the bench.`);
  }
  await resetDemo();
}

async function assertPasscode() {
  const passcode = `ops-${crypto.randomBytes(12).toString("hex")}`;
  const passPort = 4195;
  const passBase = `http://127.0.0.1:${passPort}`;
  const child = spawn("node", ["dist/server.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(passPort),
      OPS_PASSCODE: passcode,
      INTAKE_WEBHOOK_URL: "",
      DISPATCH_WEBHOOK_URL: "",
      PUBLIC_BASE_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const deadline = Date.now() + 15000;
  let up = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${passBase}/api/health`);
      if (response.ok) {
        up = true;
        break;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!up) {
    child.kill("SIGTERM");
    fail("The passcode server did not answer /api/health.");
  }
  try {
    const blocked = await fetch(`${passBase}/api/state`);
    if (blocked.status !== 401) fail(`Ops state without a passcode returned ${blocked.status}.`);
    const opened = await fetch(`${passBase}/api/state`, { headers: { "X-Ops-Passcode": passcode } });
    if (opened.status !== 200) fail(`Ops state with the passcode returned ${opened.status}.`);
    const job = await fetch(`${passBase}/api/jobs/job_hill_st`);
    if (job.status !== 200) fail(`A customer job read returned ${job.status} while the passcode was set.`);
    const health = await fetch(`${passBase}/api/health`);
    if (health.status !== 200) fail(`Health returned ${health.status} while the passcode was set.`);
    const resetBlocked = await fetch(`${passBase}/api/demo/reset`, { method: "POST" });
    if (resetBlocked.status !== 401) fail(`Reset without a passcode returned ${resetBlocked.status}.`);
    const resetOpened = await fetch(`${passBase}/api/demo/reset`, {
      method: "POST",
      headers: { "X-Ops-Passcode": passcode },
    });
    if (resetOpened.status !== 200) fail(`Reset with the passcode returned ${resetOpened.status}.`);
    const progressBlocked = await fetch(`${passBase}/api/jobs/job_hill_st/progress`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ step: "done" }),
    });
    if (progressBlocked.status !== 401) fail(`Progress without a passcode returned ${progressBlocked.status}.`);
  } finally {
    child.kill("SIGTERM");
  }
}

async function expectStep(page, name) {
  const current = page.locator(".steps li[aria-current='step']");
  await current.waitFor();
  const text = (await current.innerText()).replace(/✓/g, "").replace(/\s+/g, " ").trim();
  if (text !== name) fail(`Tracker step was ${JSON.stringify(text)}, expected ${name}.`);
}

async function walkFourSteps(page, viewport, dispatchBody) {
  await fetch(`${baseB}/api/demo/reset`, { method: "POST" });
  dispatchBody.current = null;
  const created = await postJson(`${baseB}/api/inquiries`, {
    note: apartmentNote,
    homeSize: "apartment",
    guestTier: "<25",
    address: "42 Packard St, Ann Arbor",
    preferredWindow: "11:00 AM",
    serviceDate: anchorDate,
  });
  if (created.response.status !== 201) fail(`Lifecycle inquiry returned ${created.response.status}.`);
  const id = created.body.job.id;
  const confirmed = await postJson(`${baseB}/api/jobs/${id}/confirm`, {});
  if (confirmed.response.status !== 200 || confirmed.body.job.status !== "confirmed") {
    fail(`Lifecycle confirm returned ${confirmed.response.status} ${confirmed.body?.job?.status ?? ""}.`);
  }
  await page.goto(`${baseB}/track/${id}`, { waitUntil: "domcontentloaded" });
  await expectStep(page, "Confirmed");
  await page.getByText("Waiting for Grok Bot crew assignment…").waitFor();
  await assertFits(page, `${viewport.name} confirmed tracker`);
  const token = dispatchBody.current?.callback_token;
  if (!token) fail("The dispatch webhook did not record a callback.");
  const dispatched = await fetch(`${baseB}/api/jobs/${id}/dispatch`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-callback-token": token },
    body: "{}",
  });
  if (!dispatched.ok) fail(`Lifecycle dispatch returned ${dispatched.status}.`);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectStep(page, "Dispatched");

  await page.goto(`${baseB}/crew`, { waitUntil: "domcontentloaded" });
  if (!page.url().endsWith("/ops")) fail(`Crew bookmark stayed on ${page.url()}.`);
  const packard = page.locator("article.job-item", { hasText: "42 Packard St" });
  await packard.waitFor();
  const dateLabels = await optionLabels(page, "Service date");
  if (dateLabels.length !== 14) fail(`Ops listed ${dateLabels.length} service dates.`);
  const labels = upcomingLabels();
  await chooseServiceDate(page, labels[labels.length - 1]);
  await chooseServiceDate(page, "Sunday, Dec 6");
  await packard.waitFor();
  await packard.locator(".route li").first().waitFor();
  await packard.getByText(/crew ·/).waitFor();
  await assertClean(page, `${viewport.name} crew`, true);
  await assertFits(page, `${viewport.name} crew`);
  await settle(page);
  await page.screenshot({ path: `${artifacts}/spiffy-${viewport.name}-crew.png`, fullPage: true });
  await packard.getByRole("button", { name: "On my way" }).click();
  await packard.getByRole("link", { name: "Customer tracker" }).click();
  await expectStep(page, "On the way");
  await page.getByRole("heading", { name: /On the way/ }).waitFor();
  if ((await page.getByText("Waiting for Grok Bot crew assignment…").count()) !== 0) {
    fail("The tracker still waited for dispatch after the crew was on the way.");
  }
  await page.goto(`${baseB}/crew`, { waitUntil: "domcontentloaded" });
  await packard.getByRole("button", { name: "Done" }).click();
  await page.goto(`${baseB}/track/${id}`, { waitUntil: "domcontentloaded" });
  await expectStep(page, "Done");
  await page.getByRole("heading", { name: "Done Cleanup complete." }).waitFor();
  const checks = await page.locator(".steps .mark").count();
  if (checks !== 4) fail(`The done tracker showed ${checks} checks.`);
  await assertClean(page, `${viewport.name} done tracker`, false);
  await assertFits(page, `${viewport.name} done tracker`);
  await settle(page);
  await page.screenshot({ path: `${artifacts}/spiffy-${viewport.name}-tracker-done.png`, fullPage: true });
  if (viewport.name === "mobile") {
    await page.screenshot({ path: `${artifacts}/spiffy-pr7-mobile-tracker-done.png`, fullPage: true });
  }
}

async function freshInquiry(page) {
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => sessionStorage.clear());
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /WE CLEAN/ }).waitFor();
}

async function runViewport(page, viewport, dispatchBody) {
  const mobile = viewport.name === "mobile";
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await walkFourSteps(page, viewport, dispatchBody);
  await resetDemo();

  await page.goto(`${base}/ops`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /Needs review/ }).waitFor();
  await page.getByText("Intake: Demo mode · Dispatch: Demo mode").waitFor();
  if (!page.url().endsWith("/ops")) fail(`Deep link left /ops at ${page.url()}.`);
  await assertFits(page, `${viewport.name} ops deep link`);
  await settle(page);
  await page.screenshot({
    path: `${artifacts}/spiffy-${viewport.name}-ops.png`,
    fullPage: true,
  });

  await page.goto(`${base}/quote/job_hill_st`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Review your booking" }).waitFor();
  await page.getByLabel("$648 flat price").waitFor();
  if (!page.url().includes("/quote/job_hill_st")) fail(`Deep link left the quote at ${page.url()}.`);
  const card = await page.locator(".card").evaluate((el) => getComputedStyle(el).position);
  if (mobile && card !== "static") fail(`The mobile price card is ${card}.`);
  if (!mobile && card !== "sticky") fail(`The desktop price card is ${card}.`);
  await assertClean(page, `${viewport.name} quote deep link`, false);
  await assertFits(page, `${viewport.name} quote deep link`);

  await page.goto(`${base}/track/job_hill_st`, { waitUntil: "domcontentloaded" });
  await page.getByText("With John & Dre").waitFor();
  await page.getByRole("heading", { name: "Waiting for review" }).waitFor();
  if (!page.url().includes("/track/job_hill_st")) fail(`Deep link left the tracker at ${page.url()}.`);
  await assertClean(page, `${viewport.name} tracker deep link`, false);
  await assertFits(page, `${viewport.name} tracker deep link`);

  await freshInquiry(page);
  await page.getByRole("textbox", { name: /Describe the party/ }).fill("leftover text that should disappear");
  await page.getByRole("textbox", { name: "Address" }).fill("999 Nowhere");
  await page.getByRole("button", { name: "Demo: 90-guest frat house" }).click();
  await page.getByRole("button", { name: /Dishes & kitchen reset/ }).waitFor();
  const note = await page.getByRole("textbox", { name: /Describe the party/ }).inputValue();
  const address = await page.getByRole("textbox", { name: "Address" }).inputValue();
  if (note !== sampleNote) fail(`Sample note was ${JSON.stringify(note)}.`);
  if (address !== "814 Hill St") fail(`Sample address was ${JSON.stringify(address)}.`);
  for (const name of ["Large / Frat", "60+"]) {
    const pressed = await page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
    if (pressed !== "true") fail(`${name} was not selected.`);
  }
  const dishes = await page.getByRole("button", { name: /Dishes & kitchen reset/ }).getAttribute("aria-pressed");
  if (dishes !== "true") fail("Dishes was not selected.");
  const arrivalText = await page.getByRole("combobox", { name: "Arrival" }).innerText();
  if (!arrivalText.includes("10:00–10:30 AM")) fail(`Arrival was ${arrivalText}.`);
  const arrivalLabels = await optionLabels(page, "Arrival");
  if (!arrivalLabels.includes("1:00–1:30 PM")) fail(`Arrival options were ${arrivalLabels.join(", ")}.`);
  const inquiryDates = await optionLabels(page, "Service date");
  if (inquiryDates.length !== 14) fail(`Inquiry listed ${inquiryDates.length} service dates.`);
  const confirmed = await page
    .getByRole("checkbox", { name: "Confirm service address: 814 Hill St, Ann Arbor, MI" })
    .getAttribute("aria-checked");
  if (confirmed !== "true") fail("The Hill St address was not confirmed.");
  const fridge = await page.getByRole("button", { name: /Inside fridge/ }).getAttribute("aria-pressed");
  if (fridge !== "false") fail("Inside fridge was selected by the sample.");
  await assertClean(page, `${viewport.name} inquiry`, false);
  await assertFits(page, `${viewport.name} inquiry`);
  if ((await page.getByText("Add photos").count()) !== 0) fail(`${viewport.name} inquiry still offers photo upload.`);
  if ((await page.getByText(/spot hazards/i).count()) !== 0) fail(`${viewport.name} inquiry still claims photo hazard detection.`);
  await settle(page);
  await page.screenshot({
    path: `${artifacts}/spiffy-${viewport.name}-inquiry.png`,
    fullPage: true,
  });
  await page.screenshot({
    path: `${artifacts}/spiffy-pr7-${viewport.name}-inquiry.png`,
    fullPage: true,
  });
  const dayLabels = upcomingLabels();
  await chooseServiceDate(page, dayLabels[dayLabels.length - 1]);
  await chooseServiceDate(page, "Sunday, Dec 6");
  await page.getByRole("button", { name: "House", exact: true }).click();
  await page.getByRole("button", { name: "Large / Frat", exact: true }).click();
  await page.getByRole("button", { name: "Under 25", exact: true }).click();
  await page.getByText("Your note mentions ~90 guests, which quotes at the 60+ tier.").waitFor();
  await page.getByRole("button", { name: "Switch to 60+" }).click();
  await page.getByRole("button", { name: "Under 25", exact: true }).click();
  await page.getByRole("button", { name: "25–60", exact: true }).click();
  await pickOption(page, "Arrival", "9:00–9:30 AM");
  await pickOption(page, "Arrival", "10:00–10:30 AM");
  await page.getByRole("button", { name: /Dishes & kitchen reset/ }).click();
  await page.getByRole("button", { name: /Dishes & kitchen reset/ }).click();
  await page.getByRole("link", { name: "Ops" }).click();
  await page.getByRole("heading", { name: /Needs review/ }).waitFor();
  if ((await page.getByRole("link", { name: "Crew" }).count()) !== 0) fail("Ops still links to Crew.");
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Get instant quote" }).click();
  await page.getByText("Your note mentioned about 90 guests, so we quoted the 60+ tier.").waitFor();
  await page.getByText("Selected: 25–60 · Note mentions ~90 · Quoted: 60+ tier").waitFor();
  await page.getByLabel("$648 flat price").waitFor();
  await page.getByText("3 cleaners · about 4.5 hours").waitFor();
  const up = await dollarsDuring(page, () => page.getByRole("button", { name: /Inside fridge/ }).click());
  await page.getByText("3 cleaners · about 5 hours").waitFor();
  if (!up.includes(687) || !up.some((value) => value > 648 && value < 687)) {
    fail(`The total jumped to $687 without a roll: ${[...new Set(up)].join(", ")}.`);
  }
  const down = await dollarsDuring(page, () => page.getByRole("button", { name: /Inside fridge/ }).click());
  if (!down.includes(648)) fail(`The total did not return to $648: ${[...new Set(down)].join(", ")}.`);
  const quoteUrl = page.url();
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByRole("heading", { name: /WE CLEAN/ }).waitFor();
  await page.goto(quoteUrl, { waitUntil: "domcontentloaded" });
  await page.getByLabel("$648 flat price").waitFor();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm booking" }).waitFor();
  const phase = await page.locator(".cta").getAttribute("class");
  if (!phase?.includes("phase-confirm")) fail("Continue did not change into Confirm booking.");
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("checkbox").click();
  await page.getByRole("checkbox").click();
  await assertClean(page, `${viewport.name} quote`, false);
  await assertFits(page, `${viewport.name} quote`);
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await page.getByRole("heading", { name: "Waiting for review" }).waitFor();
  if (!page.url().includes("/track/")) fail(`Confirm did not open the tracker: ${page.url()}.`);
  await assertClean(page, `${viewport.name} sample tracker`, false);
  await assertFits(page, `${viewport.name} sample tracker`);
  await page.getByRole("button", { name: "Reschedule or cancel" }).click();
  await page.locator(".policy").waitFor();

  await page.goto(`${base}/ops`, { waitUntil: "domcontentloaded" });
  for (const label of [upcomingLabels().at(-1), "Sunday, Dec 6"]) {
    await chooseServiceDate(page, label);
  }
  await page.getByRole("heading", { name: "814 Hill St" }).first().waitFor();
  const hillsBefore = await page.getByRole("heading", { name: "814 Hill St" }).count();
  if (hillsBefore < 2) fail(`The new Hill St job was missing from ops (${hillsBefore}).`);
  if ((await page.locator(".roster-row").count()) !== 10) fail("Sunday did not list 10 cleaners.");
  await page.locator(".roster-row", { hasText: "Priya" }).filter({ hasText: "Bench" }).waitFor();
  await page.locator(".roster-row", { hasText: "John" }).filter({ hasText: "Assigned" }).filter({ hasText: "Hill St" }).waitFor();
  if (mobile) {
    const head = await page.locator(".roster-head").evaluate((el) => getComputedStyle(el).display);
    if (head !== "none") fail("The mobile roster still shows the wide column header.");
  }
  await assertFits(page, `${viewport.name} ops with the new job`);
  await page.getByRole("button", { name: "Approve & dispatch" }).first().click();
  await page.getByText("Hill St approved and dispatched.").waitFor();
  if (!mobile) {
    await settle(page);
    await page.screenshot({ path: `${artifacts}/spiffy-pr7-desktop-ops.png`, fullPage: true });
  }
  await page.getByRole("heading", { name: /Needs review 1/ }).waitFor();
  await page.getByRole("button", { name: "Simulate drop" }).click();
  await page.getByText("Priya replaced John. Arrival window unchanged.").waitFor();
  await page.locator(".roster-row", { hasText: "John" }).filter({ hasText: "Off" }).waitFor();
  await page.locator(".roster-row", { hasText: "Priya" }).filter({ hasText: "Assigned" }).filter({ hasText: "Hill St" }).waitFor();
  await page.locator(".roster-row", { hasText: "Sam" }).filter({ hasText: "Bench" }).waitFor();
  await page.locator(".roster-row", { hasText: "Marcus" }).filter({ hasText: "Bench" }).waitFor();
  await page.locator("article.job-item", { hasText: "Priya replaced John" }).getByRole("link", { name: "Customer tracker" }).click();
  await page.getByText("With Dre & Priya").waitFor();
  await page.getByText("Priya replaced John. Arrival window unchanged.").waitFor();
  await page.getByRole("heading", { name: /Arriving Sunday,\s*10:00–10:30 AM/ }).waitFor();
  if (!page.url().includes("/track/job_hill_st")) fail(`Customer tracker opened ${page.url()}.`);
  await assertClean(page, `${viewport.name} backfill tracker`, false);
  await assertFits(page, `${viewport.name} backfill tracker`);
  if (mobile) {
    await settle(page);
    await page.screenshot({ path: `${artifacts}/spiffy-mobile-tracker.png`, fullPage: true });
  }

  await freshInquiry(page);
  await page.getByRole("textbox", { name: /Describe the party/ }).fill(apartmentNote);
  await page.getByRole("textbox", { name: "Address" }).fill("42 Packard St, Ann Arbor");
  await page.getByRole("button", { name: "Apartment", exact: true }).click();
  await page.getByRole("button", { name: "Under 25", exact: true }).click();
  await pickOption(page, "Arrival", "11:00–11:30 AM");
  await page.getByRole("checkbox", { name: /Confirm service address: 42 Packard St, Ann Arbor, MI/ }).click();
  await page.getByRole("button", { name: "Get instant quote" }).click();
  await page.getByLabel("$169 flat price").waitFor();
  await page.getByText("1 cleaner · about 2.5 hours").waitFor();
  if ((await page.getByText(/so we quoted/).count()) !== 0) fail("The apartment quote changed the guest tier.");
  await assertClean(page, `${viewport.name} apartment quote`, false);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await page.getByRole("heading", { name: /Arriving Sunday/ }).waitFor();
  if ((await page.getByRole("heading", { name: "Waiting for review" }).count()) !== 0) {
    fail("The apartment waited for review.");
  }
  await page.getByText("42 Packard St, Ann Arbor").waitFor();
  if (!page.url().includes("/track/")) fail(`The apartment confirm stayed on ${page.url()}.`);
  await assertClean(page, `${viewport.name} apartment tracker`, false);
  await assertFits(page, `${viewport.name} apartment tracker`);

  await page.goto(`${base}/ops`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "42 Packard St" }).waitFor();
  await page.getByRole("heading", { name: "814 Hill St" }).first().waitFor();
  if ((await page.locator(".roster-row").count()) !== 10) fail("The roster changed size after the apartment booking.");
  await assertFits(page, `${viewport.name} ops with both new jobs`);
  const packard = page.locator("article.job-item", { hasText: "42 Packard St" });
  await packard.getByRole("button", { name: "On my way" }).click();
  await packard.getByText("Crew is on the way.").waitFor();
  await packard.getByRole("button", { name: "Done" }).click();
  await packard.getByText("Cleanup complete.").waitFor();
  if ((await page.getByRole("button", { name: "Hold", exact: true }).count()) > 0) {
    await page.getByRole("button", { name: "Hold", exact: true }).click();
    await page.getByText("On hold").waitFor();
  }
  const hillCards = page.locator("article.job-item", { hasText: "814 Hill St" });
  const hillIndex = await hillCards.evaluateAll((nodes) =>
    nodes.findIndex((node) => [...node.querySelectorAll("button")].some((button) => button.textContent?.trim() === "On my way")),
  );
  if (hillIndex < 0) fail("No dispatched Hill St job was ready.");
  const hillShift = hillCards.nth(hillIndex);
  await hillShift.getByRole("button", { name: "On my way" }).click();
  await hillShift.getByRole("button", { name: "On my way" }).waitFor({ state: "detached" });
  await hillShift.getByRole("button", { name: "Done" }).click();
  await hillShift.getByText("Cleanup complete.").waitFor();
  await page.getByRole("button", { name: "Reset demo" }).click();
  await page.locator(".roster-row", { hasText: "Maya" }).filter({ hasText: "Assigned" }).filter({ hasText: "Hill St" }).waitFor();
  await page.locator(".roster-row", { hasText: "John" }).filter({ hasText: "Assigned" }).filter({ hasText: "Hill St" }).waitFor();
  await page.locator(".roster-row", { hasText: "Dre" }).filter({ hasText: "Assigned" }).filter({ hasText: "Hill St" }).waitFor();
  for (const name of ["Priya", "Sam", "Marcus"]) {
    await page.locator(".roster-row", { hasText: name }).filter({ hasText: "Bench" }).waitFor();
  }
  if ((await page.getByRole("heading", { name: "814 Hill St" }).count()) !== 1) fail("Reset demo left an extra Hill St job.");
  if ((await page.getByRole("heading", { name: "42 Packard St" }).count()) !== 0) fail("Reset demo left Packard St.");
  await assertFits(page, `${viewport.name} ops after reset`);

  await page.goto(`${base}/track/job_missing`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "This demo was reset. Start a new booking." }).waitFor();
  await assertFits(page, `${viewport.name} reset message`);
  await page.getByRole("link", { name: "Start a new booking" }).click();
  await page.getByRole("heading", { name: /WE CLEAN/ }).waitFor();
}

const dispatchBody = { current: null };
let stub = null;
let serverB = null;

function listen(server, portNumber) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(portNumber, "127.0.0.1", resolve);
  });
}

async function waitForUrl(url) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The process is still booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  fail(`Nothing answered ${url}.`);
}

async function assertIntakePoll(page) {
  const intakePort = 4193;
  const appPort = 4195;
  const appBase = `http://127.0.0.1:${appPort}`;
  let token = "";
  const intake = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        token = JSON.parse(Buffer.concat(chunks).toString("utf8")).callback_token ?? "";
      } catch {
        token = "";
      }
      res.writeHead(202);
      res.end();
    });
  });
  await listen(intake, intakePort);
  const child = spawn("node", ["dist/server.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(appPort),
      INTAKE_WEBHOOK_URL: `http://127.0.0.1:${intakePort}/intake`,
      DISPATCH_WEBHOOK_URL: "",
      PUBLIC_BASE_URL: "",
      OPS_PASSCODE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await waitForUrl(`${appBase}/api/health`);
    const created = await postJson(`${appBase}/api/inquiries`, {
      note: "House party for about 90 guests in a small apartment.",
      homeSize: "apartment",
      guestTier: "<25",
      address: "712 Oakland Ave, Ann Arbor, MI",
      preferredWindow: "1:00 PM",
      serviceDate: anchorDate,
    });
    if (created.response.status !== 201) fail(`Intake poll inquiry returned ${created.response.status}.`);
    if (created.body.job.intakeCheck !== "waiting") fail(`Intake check started as ${created.body.job.intakeCheck}.`);
    if (created.body.job.arrivalWindow !== "1:00–1:30 PM") fail(`1:00 PM arrived as ${created.body.job.arrivalWindow}.`);
    const deadline = Date.now() + 5000;
    while (!token && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!token) fail("The intake webhook did not record a callback token.");
    await page.goto(`${appBase}/quote/${created.body.job.id}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Grok Bot is checking your note…").waitFor();
    await page.getByText("Selected: Under 25 · Note mentions ~90 · Quoted: 60+ tier").waitFor();
    const quoted = await fetch(`${appBase}/api/jobs/${created.body.job.id}/quote`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-callback-token": token },
      body: JSON.stringify({ guest_count: 90, guest_phrase: "about 90 guests", hazards: [], suggested_add_ons: [] }),
    });
    if (!quoted.ok) fail(`Intake callback returned ${quoted.status}.`);
    await page.getByText("Checked by Grok Bot").waitFor({ timeout: 8000 });
    await assertFits(page, "quote intake poll");
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => intake.close(resolve));
  }
}

async function checkPasscodePrompt(page) {
  const passcode = `ops-${crypto.randomBytes(12).toString("hex")}`;
  const passPort = 4194;
  const passBase = `http://127.0.0.1:${passPort}`;
  const child = spawn("node", ["dist/server.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(passPort),
      OPS_PASSCODE: passcode,
      INTAKE_WEBHOOK_URL: "",
      DISPATCH_WEBHOOK_URL: "",
      PUBLIC_BASE_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => undefined);
  child.stderr.on("data", () => undefined);
  try {
    await waitForUrl(`${passBase}/api/health`);
    await page.goto(`${passBase}/ops`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Ops passcode" }).waitFor();
    await page.getByLabel("Passcode").fill("nope");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("That passcode did not match.").waitFor();
    await page.getByLabel("Passcode").fill(passcode);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("heading", { name: /Needs review/ }).waitFor();
    await page.goto(`${passBase}/crew`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: /Needs review/ }).waitFor();
    if (!page.url().endsWith("/ops")) fail(`Crew bookmark stayed on ${page.url()}.`);
    await assertFits(page, "passcode crew");
  } finally {
    child.kill("SIGTERM");
    await page.evaluate(() => sessionStorage.removeItem("spiffy-ops-passcode")).catch(() => undefined);
  }
}

try {
  await waitForHealth();
  await assertDatesAndProgress();
  await assertPasscode();
  stub = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (text) {
        try {
          dispatchBody.current = JSON.parse(text);
        } catch {
          dispatchBody.current = null;
        }
      }
      res.writeHead(202);
      res.end();
    });
  });
  await listen(stub, stubPort);
  serverB = spawn("node", ["dist/server.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(portB),
      INTAKE_WEBHOOK_URL: "",
      DISPATCH_WEBHOOK_URL: `http://127.0.0.1:${stubPort}/dispatch`,
      PUBLIC_BASE_URL: "",
      OPS_PASSCODE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverB.stdout.on("data", (chunk) => {
    serverBLog += chunk.toString();
  });
  serverB.stderr.on("data", (chunk) => {
    serverBLog += chunk.toString();
  });
  await waitForUrl(`${baseB}/api/health`);
  await mkdir(artifacts, { recursive: true });
  for (const path of ["/ops", "/crew", "/quote/job_hill_st", "/track/job_hill_st"]) {
    await assertDocument(path);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: "/usr/local/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    reducedMotion: "no-preference",
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/^Failed to load resource: the server responded with a status of (401|404) /.test(text)) return;
    consoleErrors.push(text);
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/state" && !page.url().includes("/ops") && !page.url().includes("/crew")) {
      httpErrors.push(`customer request ${path} from ${page.url()}`);
    }
  });
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    const missingJob = response.url().includes("/api/jobs/job_missing");
    const passcodeDenied = response.status() === 401 && path === "/api/state";
    if (response.status() >= 400 && !missingJob && !passcodeDenied) {
      httpErrors.push(`${response.status()} ${response.url()}`);
    }
    if (!path.startsWith("/api/")) return;
    bodies.push(
      response.text().then(
        (text) => ({ path, text }),
        () => null,
      ),
    );
  });

  await assertIntakePoll(page);
  await runViewport(page, { name: "desktop", width: 1280, height: 800 }, dispatchBody);
  await runViewport(page, { name: "mobile", width: 390, height: 844 }, dispatchBody);
  await page.setViewportSize({ width: 390, height: 844 });
  await checkPasscodePrompt(page);

  const apiBodies = (await Promise.all(bodies)).filter((body) => body);
  for (const body of apiBodies) {
    for (const word of tokenWords) {
      if (body.text.includes(word)) fail(`${body.path} included ${word}.`);
    }
    const customer = body.path === "/api/inquiries" || /^\/api\/jobs\/[^/]+$/.test(body.path) || body.path.endsWith("/confirm");
    if (customer) {
      for (const word of payWords) {
        if (body.text.includes(word)) fail(`${body.path} included ${word}.`);
      }
    }
  }
  if (
    serverLog.includes("callback_token") ||
    serverLog.includes("callbackToken") ||
    serverBLog.includes("callback_token") ||
    serverBLog.includes("callbackToken")
  ) {
    fail("The server log included a callback token.");
  }
  if (consoleErrors.length > 0) fail(`Console errors:\n${consoleErrors.join("\n")}`);
  if (httpErrors.length > 0) fail(`Request failures:\n${httpErrors.join("\n")}`);

  const summary = [
    "Desktop 1280x800 and mobile 390x844 both passed.",
    "Sample inquiry replaced the draft, quoted $648, rolled to $687 and back, and confirmed into the tracker.",
    "Approve and dispatch, then simulate drop, replaced John with Priya and kept 10:00–10:30 AM.",
    "The customer tracker showed With Dre & Priya and the backfill update.",
    "An apartment note for 15 guests quoted $169 and booked without review.",
    "Both new jobs appeared beside the Sunday Hill St job. Reset demo restored Maya, John, and Dre, with Priya, Sam, and Marcus on the bench.",
    "Deep links for /ops, /crew, /quote/job_hill_st, and /track/job_hill_st served the app. /crew redirects to /ops.",
    "The tracker walked Confirmed, Dispatched, On the way, and Done, with checks on the finished steps. Ops moved a dispatched job.",
    "A Dec 8 booking left the Dec 6 bench unchanged. Ops state returned 401 without the passcode and 200 with it.",
    "/api/health returned 200.",
    "No callback token, crew pay, or internal code on a customer screen. No horizontal overflow.",
    `console errors: ${consoleErrors.length}`,
  ].join("\n");
  await writeFile(`${artifacts}/spiffy-e2e-check.txt`, `${summary}\n`);
  console.log(summary);
} catch (error) {
  if (!process.exitCode) process.exitCode = 1;
  console.error(error instanceof Error ? error.message : error);
} finally {
  await browser?.close().catch(() => undefined);
  server.kill("SIGTERM");
  serverB?.kill("SIGTERM");
  stub?.close();
}

if (process.exitCode) process.exit(process.exitCode);
