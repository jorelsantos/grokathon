import { spawn } from "node:child_process";
import fs from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const port = 4173;
const base = `http://127.0.0.1:${port}`;
const artifacts = "/opt/cursor/artifacts";
const secrets = [
  "callback_token",
  "callbackToken",
  "perCleaner",
  "crewPay",
  "129.60",
  "388.80",
  "101.40",
];
const phones = ["(734) 555-0194", "(734) 555-0100"];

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

const requests = [];
const bodies = [];
const bodyReads = [];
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

async function assertClean(page, label, allowPhones = false) {
  const text = await page.locator("body").innerText();
  const banned = allowPhones ? secrets : [...secrets, ...phones];
  for (const word of banned) {
    if (text.includes(word)) fail(`${label} showed ${word}`);
  }
}

try {
  await waitForHealth();
  await mkdir(artifacts, { recursive: true });
  browser = await chromium.launch({
    headless: true,
    executablePath: "/usr/local/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  await page.emulateMedia({ colorScheme: "light" });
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
    bodyReads.push(
      response.text().then(
        (text) => bodies.push({ path, text }),
        () => undefined,
      ),
    );
  });

  await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole("button", { name: "Demo: 90-guest frat house" }).click();
  await page.getByRole("button", { name: /Dishes & kitchen reset/ }).waitFor({ state: "visible" });
  await page.getByRole("checkbox", { name: "Confirm service address: 814 Hill St, Ann Arbor, MI" }).waitFor();
  await page.getByRole("button", { name: "Under 25", exact: true }).click();
  await page.getByText("Your note mentions ~90 guests, which quotes at the 60+ tier.").waitFor();
  await page.waitForTimeout(600);
  await assertClean(page, "Screen 1");
  await page.screenshot({ path: `${artifacts}/spiffy-screen-1-inquiry.png`, fullPage: true });

  await page.getByRole("button", { name: "Get instant quote" }).click();
  await page.getByText("Your note mentioned about 90 guests, so we quoted the 60+ tier.").waitFor();
  await page.getByText("Selected: Under 25 · Note mentions ~90 · Quoted: 60+ tier").waitFor();
  await page.getByText("$648").waitFor();
  await page.getByRole("button", { name: "Continue" }).waitFor();
  await page.waitForTimeout(400);
  await assertClean(page, "Screen 2");
  await page.screenshot({ path: `${artifacts}/spiffy-screen-2-quote.png`, fullPage: true });

  await page.getByRole("button", { name: /Inside fridge/ }).click();
  await page.getByText("3 cleaners · about 5 hours").waitFor();
  await page.getByLabel("$687 flat price").waitFor();
  await page.getByRole("button", { name: /Inside fridge/ }).click();
  await page.getByLabel("$648 flat price").waitFor();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm booking" }).waitFor();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Continue" }).waitFor();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await page.getByRole("heading", { name: "Waiting for review" }).waitFor();
  if (!page.url().includes("/track/")) fail(`Confirm did not open the tracker: ${page.url()}`);
  await assertClean(page, "Tracker", true);

  const customerRequests = [...requests];
  if (customerRequests.some((path) => path === "/api/state")) fail("A customer screen called /api/state.");

  await fetch(`${base}/api/demo/reset`, { method: "POST" });
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: /Describe the party/ }).fill("Need the living room picked up after a small get-together.");
  await page.getByRole("textbox", { name: "Address" }).fill("500 Packard St, Ann Arbor");
  await page.getByRole("button", { name: "Apartment", exact: true }).click();
  await page.getByRole("button", { name: "Under 25", exact: true }).click();
  await page.getByRole("combobox", { name: "Arrival" }).click();
  await page.getByRole("option", { name: "11:00–11:30 AM", exact: true }).click();
  await page.getByRole("checkbox", { name: /Confirm service address: 500 Packard St, Ann Arbor, MI/ }).click();
  await page.getByRole("button", { name: "Get instant quote" }).click();
  await page.getByLabel("$169 flat price").waitFor();
  if ((await page.getByText(/quoted the/).count()) !== 0) fail("The custom inquiry showed a guest bump.");
  await page.getByText("1 cleaner · about 2.5 hours").waitFor();
  await assertClean(page, "Custom quote");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await page.getByRole("heading", { name: /Arriving Sunday/ }).waitFor();
  await page.getByText("500 Packard St, Ann Arbor").waitFor();
  await assertClean(page, "Custom tracker", true);

  await Promise.all(bodyReads);
  const beforeOps = requests.length;
  for (const body of bodies) {
    if (body.text.includes("callback_token") || body.text.includes("callbackToken")) {
      fail(`${body.path} included a callback token.`);
    }
    if ((body.path === "/api/inquiries" || body.path.startsWith("/api/jobs")) && /perCleaner|crewPay|"hourly"/.test(body.text)) {
      fail(`${body.path} included crew pay.`);
    }
  }
  if (requests.slice(0, beforeOps).some((path) => path === "/api/state")) fail("A customer screen called /api/state.");

  await page.goto(`${base}/ops`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: /Needs review/ }).waitFor();
  await page.getByRole("button", { name: "Reset demo" }).click();
  await page.getByText("Maya").waitFor();
  await page.getByText("John").waitFor();

  if (consoleErrors.length > 0) fail(`Console errors:\n${consoleErrors.join("\n")}`);
  const summary = [
    "Screen 1 and Screen 2 passed in headless Chrome.",
    "Hill St demo showed the 60+ bump from the note and confirmed to /track.",
    "Custom Packard inquiry quoted $169 with no bump and confirmed.",
    "Customer calls did not include /api/state, crew pay, or a callback token.",
    "Ops roster and Reset demo still answer.",
    `console errors: ${consoleErrors.length}`,
  ].join("\n");
  await writeFile(`${artifacts}/spiffy-screen-check.txt`, `${summary}\n`);
  console.log(summary);
} catch (error) {
  if (!process.exitCode) process.exitCode = 1;
  console.error(error instanceof Error ? error.message : error);
} finally {
  await browser?.close().catch(() => undefined);
  server.kill("SIGTERM");
}

if (process.exitCode) process.exit(process.exitCode);
