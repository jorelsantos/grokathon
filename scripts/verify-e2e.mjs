import { spawn } from "node:child_process";
import fs from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const port = 4196;
const base = `http://127.0.0.1:${port}`;
const artifacts = "/opt/cursor/artifacts";
const sampleNote =
  "Throwing a ~90-person house party on Hill St Saturday night. Need Sunday 10am cleanup—some broken glass by the patio and the kitchen is gonna be rough.";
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

async function freshInquiry(page) {
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => sessionStorage.clear());
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /Let us handle this morning/ }).waitFor();
}

async function runViewport(page, viewport) {
  const mobile = viewport.name === "mobile";
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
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
  await page.getByRole("button", { name: /Try sample/ }).click();
  await page.getByRole("button", { name: /Dishes & kitchen reset/ }).waitFor();
  const note = await page.getByRole("textbox", { name: /Describe the party/ }).inputValue();
  const address = await page.getByRole("textbox", { name: "Address" }).inputValue();
  if (note !== sampleNote) fail(`Sample note was ${JSON.stringify(note)}.`);
  if (address !== "814 Hill St, Ann Arbor") fail(`Sample address was ${JSON.stringify(address)}.`);
  for (const name of ["Large / Frat", "25–60", "10:00 AM", "Dishes & kitchen reset"]) {
    const pressed = await page.getByRole("button", { name }).first().getAttribute("aria-pressed");
    if (pressed !== "true") fail(`${name} was not selected.`);
  }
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

  await page.getByRole("button", { name: "Get instant quote" }).click();
  await page.getByText("Your note mentioned about 90 guests, so we quoted the 60+ tier.").waitFor();
  await page.getByLabel("$648 flat price").waitFor();
  await page.getByText("3 cleaners · about 4.5 hours").waitFor();
  const up = await dollarsDuring(page, () => page.getByRole("button", { name: /Inside fridge/ }).click());
  await page.getByText("3 cleaners · about 5 hours").waitFor();
  if (!up.includes(687) || !up.some((value) => value > 648 && value < 687)) {
    fail(`The total jumped to $687 without a roll: ${[...new Set(up)].join(", ")}.`);
  }
  const down = await dollarsDuring(page, () => page.getByRole("button", { name: /Inside fridge/ }).click());
  if (!down.includes(648)) fail(`The total did not return to $648: ${[...new Set(down)].join(", ")}.`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm booking" }).waitFor();
  const phase = await page.locator(".cta").getAttribute("class");
  if (!phase?.includes("phase-confirm")) fail("Continue did not change into Confirm booking.");
  await assertClean(page, `${viewport.name} quote`, false);
  await assertFits(page, `${viewport.name} quote`);
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await page.getByRole("heading", { name: "Waiting for review" }).waitFor();
  if (!page.url().includes("/track/")) fail(`Confirm did not open the tracker: ${page.url()}.`);
  await assertClean(page, `${viewport.name} sample tracker`, false);
  await assertFits(page, `${viewport.name} sample tracker`);

  await page.goto(`${base}/ops`, { waitUntil: "domcontentloaded" });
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
  await page.getByRole("button", { name: "11:00 AM", exact: true }).click();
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
}

try {
  await waitForHealth();
  await mkdir(artifacts, { recursive: true });
  for (const path of ["/ops", "/quote/job_hill_st", "/track/job_hill_st"]) {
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
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/state" && !page.url().includes("/ops")) {
      httpErrors.push(`customer request ${path} from ${page.url()}`);
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 400) httpErrors.push(`${response.status()} ${response.url()}`);
    const path = new URL(response.url()).pathname;
    if (!path.startsWith("/api/")) return;
    bodies.push(
      response.text().then(
        (text) => ({ path, text }),
        () => null,
      ),
    );
  });

  await runViewport(page, { name: "desktop", width: 1280, height: 800 });
  await runViewport(page, { name: "mobile", width: 390, height: 844 });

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
  if (serverLog.includes("callback_token") || serverLog.includes("callbackToken")) {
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
    "Deep links for /ops, /quote/job_hill_st, and /track/job_hill_st served the app.",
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
}

if (process.exitCode) process.exit(process.exitCode);
