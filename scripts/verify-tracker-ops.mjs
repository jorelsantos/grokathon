import { spawn } from "node:child_process";
import fs from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const port = 4174;
const base = `http://127.0.0.1:${port}`;
const artifacts = "/opt/cursor/artifacts";

if (!fs.existsSync("dist/server.js") || !fs.existsSync("dist/client/index.html")) {
  console.error("Build first: npm run build");
  process.exit(1);
}

const server = spawn("node", ["dist/server.js"], {
  env: {
    ...process.env,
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
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  fail("The production server did not answer /api/health.");
}

function watch(page) {
  const requests = [];
  const bodies = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (request) => {
    requests.push(new URL(request.url()).pathname);
  });
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (!path.startsWith("/api/")) return;
    bodies.push(
      response.text().then(
        (text) => ({ path, text }),
        () => null,
      ),
    );
  });
  return { requests, bodies };
}

async function pills(page) {
  return page.locator("body *").evaluateAll((elements) =>
    elements
      .filter((element) => {
        const style = getComputedStyle(element);
        const radius = Number.parseFloat(style.borderRadius);
        const text = (element.textContent ?? "").trim();
        return radius >= 999 && text.length > 0 && element.children.length === 0;
      })
      .map((element) => (element.textContent ?? "").trim()),
  );
}

try {
  await waitForHealth();
  await mkdir(artifacts, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    executablePath: "/usr/local/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const ops = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const track = await browser.newPage({ viewport: { width: 1280, height: 520 } });
  await ops.emulateMedia({ colorScheme: "light" });
  await track.emulateMedia({ colorScheme: "light" });
  const opsNet = watch(ops);
  const trackNet = watch(track);

  await track.goto(`${base}/track/job_hill_st`, { waitUntil: "networkidle" });
  await track.evaluate(() => document.fonts.ready);
  await track.getByText("With John & Dre").waitFor();
  await track.getByText("Maya · (734) 555-0194").waitFor();
  await track.evaluate(() => window.scrollTo(0, 180));
  const scrollBefore = await track.evaluate(() => window.scrollY);
  if (scrollBefore < 100) fail(`Tracker did not scroll before the drop (${scrollBefore}).`);

  await ops.goto(`${base}/ops`, { waitUntil: "networkidle" });
  await ops.evaluate(() => document.fonts.ready);
  await ops.getByText("814 Hill St").waitFor();
  await ops.getByText("Large / Frat · 60+ guests · $648").waitFor();
  await ops.getByText("$129.60 each · $28.80/hr").waitFor();
  await ops.getByText("Note says about 90 guests, not 25–60.").waitFor();
  const names = ["John", "Maya", "Dre", "Priya", "Sam", "Marcus", "Devon", "Elena", "Tessa", "Noah"];
  for (const name of names) await ops.locator(".roster-row", { hasText: name }).waitFor();
  const opsPills = await pills(ops);
  if (opsPills.length > 0) fail(`Ops showed pill badges: ${opsPills.join(", ")}`);
  await ops.screenshot({ path: `${artifacts}/spiffy-screen-4-ops.png`, fullPage: true });

  await ops.getByRole("button", { name: "Approve & dispatch" }).click();
  await ops.getByText("Hill St approved and dispatched.").waitFor();
  await ops.getByRole("heading", { name: "Needs review 0" }).waitFor();

  await ops.getByRole("button", { name: "Simulate drop" }).click();
  await ops.getByText("Priya replaced John. Arrival window unchanged.").waitFor();
  await ops.locator(".roster-row", { hasText: "John" }).filter({ hasText: "Off" }).waitFor();
  await ops.locator(".roster-row", { hasText: "Priya" }).filter({ hasText: "Assigned" }).waitFor();
  await ops.locator(".roster-row", { hasText: "Priya" }).filter({ hasText: "Hill St" }).waitFor();
  await ops.locator(".roster-row", { hasText: "Sam" }).filter({ hasText: "Bench" }).waitFor();

  await track.getByText("With Dre & Priya").waitFor({ timeout: 8000 });
  await track.getByText("Priya replaced John. Arrival window unchanged.").waitFor();
  await track.getByRole("heading", { name: /Arriving Sunday,\s*10:00–10:30 AM/ }).waitFor();
  const scrollAfter = await track.evaluate(() => window.scrollY);
  if (Math.abs(scrollAfter - scrollBefore) > 2) fail(`Tracker scroll moved from ${scrollBefore} to ${scrollAfter}.`);

  const trackerText = await track.locator("body").innerText();
  for (const word of ["129.60", "28.80", "callback_token", "callbackToken", "perCleaner"]) {
    if (trackerText.includes(word)) fail(`Tracker showed ${word}`);
  }
  if (trackNet.requests.some((path) => path === "/api/state")) fail("The tracker called /api/state.");
  const trackPills = await pills(track);
  if (trackPills.length > 0) fail(`Tracker showed pill badges: ${trackPills.join(", ")}`);

  await track.setViewportSize({ width: 1280, height: 820 });
  await track.evaluate(() => window.scrollTo(0, 0));
  await track.screenshot({ path: `${artifacts}/spiffy-screen-3-tracker.png`, fullPage: true });

  await ops.getByRole("button", { name: "Reset demo" }).click();
  await ops.locator(".roster-row", { hasText: "John" }).filter({ hasText: "Assigned" }).waitFor();
  await ops.locator(".roster-row", { hasText: "Priya" }).filter({ hasText: "Bench" }).waitFor();
  await ops.locator(".roster-row", { hasText: "Maya" }).filter({ hasText: "Assigned" }).waitFor();
  await ops.locator(".roster-row", { hasText: "Dre" }).filter({ hasText: "Assigned" }).waitFor();

  const trackBodies = (await Promise.all(trackNet.bodies)).filter((body) => body);
  for (const body of trackBodies) {
    if (body.text.includes("callback_token") || body.text.includes("callbackToken")) fail(`${body.path} included a callback token.`);
    if (body.path.startsWith("/api/jobs") && /perCleaner|crewPay|"hourly"|129\.60/.test(body.text)) {
      fail(`${body.path} included crew pay.`);
    }
  }

  if (consoleErrors.length > 0) fail(`Console errors:\n${consoleErrors.join("\n")}`);
  const summary = [
    "Ops showed the 10-cleaner roster, Hill St at $648, and $129.60 each.",
    "Approve & dispatch cleared the review count.",
    "Simulate drop moved John off, assigned Priya to Hill St, and kept 10:00–10:30 AM.",
    "The tracker updated in place, kept its scroll, and showed Maya's phone with Dre and Priya.",
    "The tracker had no crew pay, no callback token, and did not call /api/state.",
    "Reset demo put John, Maya, and Dre back on Hill St and Priya on the bench.",
    `console errors: ${consoleErrors.length}`,
  ].join("\n");
  await writeFile(`${artifacts}/spiffy-screen-3-4-check.txt`, `${summary}\n`);
  console.log(summary);
} catch (error) {
  if (!process.exitCode) process.exitCode = 1;
  console.error(error instanceof Error ? error.message : error);
} finally {
  await browser?.close().catch(() => undefined);
  server.kill("SIGTERM");
}

if (process.exitCode) process.exit(process.exitCode);
