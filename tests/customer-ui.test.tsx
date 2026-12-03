// @vitest-environment jsdom

import http from "node:http";
import type { AddressInfo } from "node:net";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../client/src/App.tsx";
import { guestLabel } from "../client/src/customer/model.ts";
import { createApp } from "../server/app.ts";

const nativeFetch = globalThis.fetch;
const calls: string[] = [];

let server: http.Server;
let base = "";

beforeAll(async () => {
  const app = createApp({
    intakeWebhookUrl: null,
    dispatchWebhookUrl: null,
    publicBaseUrl: null,
    staticDir: null,
  });
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(async () => {
  calls.length = 0;
  window.history.pushState({}, "", "/");
  window.sessionStorage.clear();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(raw);
    const url = raw.startsWith("http") ? raw : `${base}${raw}`;
    return nativeFetch(url, init);
  });
  await nativeFetch(`${base}/api/demo/reset`, { method: "POST" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function textbox(name: RegExp | string): HTMLInputElement | HTMLTextAreaElement {
  return screen.getByRole("textbox", { name }) as HTMLInputElement | HTMLTextAreaElement;
}

describe("customer screens", () => {
  it("asks for the missing note before it calls the API", () => {
    render(<App />);
    const brand = screen.getByRole("link", { name: "Spiffy" });
    expect(brand.querySelector("img")?.getAttribute("src")).toBe("/logo.png");
    expect(brand.textContent ?? "").not.toContain("A2");
    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(screen.getByRole("alert").textContent).toBe("Describe the place and the party.");
    expect(calls.some((url) => url.includes("/api/"))).toBe(false);
  });

  it("quotes the Hill St sample, shows the bump, and confirms", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Demo: 90-guest frat house" }));
    expect(textbox(/Describe the party/).value).toContain("about 90 guests");
    expect(textbox("Address").value).toBe("814 Hill St");
    expect(screen.getByRole("button", { name: "Large / Frat" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: guestLabel("60+") }).getAttribute("aria-pressed")).toBe("true");
    const arrival = screen.getByRole("combobox", { name: "Arrival" });
    expect(arrival.textContent).toContain("10:00–10:30 AM");
    fireEvent.click(arrival);
    expect(screen.getByRole("option", { name: "1:00–1:30 PM" })).toBeTruthy();
    fireEvent.keyDown(arrival, { key: "Escape" });
    const serviceDate = screen.getByRole("combobox", { name: "Service date" });
    expect(serviceDate.textContent).toContain("Sunday, Dec 6");
    fireEvent.click(serviceDate);
    expect(screen.getAllByRole("option")).toHaveLength(14);
    fireEvent.keyDown(serviceDate, { key: "Escape" });
    expect(
      screen.getByRole("checkbox", { name: "Confirm service address: 814 Hill St, Ann Arbor, MI" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: /Dishes & kitchen reset/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Add-ons/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByRole("button", { name: "Add photos" })).toBeNull();
    expect(screen.queryByText(/spot hazards/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(await screen.findByText("Our team reviews large houses before confirming.")).toBeTruthy();
    expect(screen.queryByText(/Your note mentioned/)).toBeNull();
    expect(screen.queryByText(/Note mentions/)).toBeNull();
    expect(screen.getByText("Broken glass by patio.")).toBeTruthy();
    expect(screen.getByLabelText("$648 flat price")).toBeTruthy();
    expect(screen.getByText("Sunday, Dec 6 · 10:00 AM")).toBeTruthy();
    expect(screen.getByText("3 cleaners · about 4.5 hours")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Free cancellation up to 24 hours/ }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /Inside fridge/ }));
    expect(screen.getByText("3 cleaners · about 5 hours")).toBeTruthy();
    expect(await screen.findByLabelText("$687 flat price")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Inside fridge/ }));
    expect(await screen.findByLabelText("$648 flat price")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    expect(textbox(/Describe the party/).value).toContain("Hill St");
    expect(screen.getByRole("button", { name: guestLabel("60+") }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(await screen.findByLabelText("$648 flat price")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const confirm = await screen.findByRole("button", { name: "Confirm booking" });
    fireEvent.click(screen.getByRole("checkbox"));
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect((screen.getByRole("button", { name: "Confirm booking" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByRole("heading", { name: "Waiting for review" })).toBeTruthy();
    expect(window.location.pathname.startsWith("/track/")).toBe(true);
    expect(document.body.textContent ?? "").not.toContain("callback");
    expect(document.body.textContent ?? "").not.toContain("129.60");
    expect(calls.some((url) => url.includes("/api/state"))).toBe(false);
    expect(calls.some((url) => url.includes("/api/inquiries"))).toBe(true);
    expect(calls.some((url) => url.includes("/confirm"))).toBe(true);
  });

  it("quotes a free-typed inquiry without a guest bump", async () => {
    render(<App />);
    fireEvent.change(textbox(/Describe the party/), {
      target: { value: "Need the living room picked up after a small get-together." },
    });
    fireEvent.change(textbox("Address"), { target: { value: "500 Packard St, Ann Arbor" } });
    fireEvent.click(screen.getByRole("button", { name: "Apartment" }));
    fireEvent.click(screen.getByRole("button", { name: "Under 25" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Arrival" }));
    fireEvent.click(screen.getByRole("option", { name: "11:00–11:30 AM" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Confirm service address: 500 Packard St, Ann Arbor, MI/ }));
    expect(document.querySelector("input[type=file]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(await screen.findByLabelText("$169 flat price")).toBeTruthy();
    expect(screen.queryByText(/quoted the/)).toBeNull();
    expect(screen.getByText("1 cleaner · about 2.5 hours")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByRole("heading", { name: /Arriving Sunday, 11:00–11:30 AM/ })).toBeTruthy();
    expect(screen.getByText("500 Packard St, Ann Arbor, MI")).toBeTruthy();
    expect(calls.some((url) => url.includes("/api/state"))).toBe(false);
  });

  it("asks for a street, then offers the higher guest tier from the note", async () => {
    render(<App />);
    fireEvent.change(textbox("Address"), { target: { value: "Oakland Ave" } });
    expect(screen.getByText("Add a street number and a street name.")).toBeTruthy();
    fireEvent.change(textbox("Address"), { target: { value: "712 Oakland Ave" } });
    const confirm = screen.getByRole("checkbox", { name: "Confirm service address: 712 Oakland Ave, Ann Arbor, MI" });
    expect(confirm.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Demo: 90-guest frat house" }));
    fireEvent.click(screen.getByRole("button", { name: "Under 25" }));
    expect(screen.getByText("Your note mentions ~90 guests, which quotes at the 60+ tier.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch to 60+" }));
    expect(screen.queryByText(/which quotes at the/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Under 25" }));
    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(await screen.findByText("Selected: Under 25 · Note mentions ~90 · Quoted: 60+ tier")).toBeTruthy();
    expect(screen.getByText("Your note mentioned about 90 guests, so we quoted the 60+ tier.")).toBeTruthy();
  });

  it("opens a bookmarked crew link on the ops board", async () => {
    window.history.pushState({}, "", "/crew");
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Needs review/ })).toBeTruthy();
    expect(window.location.pathname).toBe("/ops");
    expect(screen.queryByRole("link", { name: "Crew" })).toBeNull();
    const dates = await screen.findByRole("combobox", { name: "Service date" });
    expect(dates.textContent).toContain("Sunday, Dec 6");
    fireEvent.click(dates);
    expect(screen.getAllByRole("option")).toHaveLength(14);
  });

  it("keeps the Sunday roster on the ops board", async () => {
    window.history.pushState({}, "", "/ops");
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Needs review/ })).toBeTruthy();
    expect(await screen.findByText("Maya")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset demo" }));
    expect(await screen.findByText("John")).toBeTruthy();
    expect(calls.some((url) => url.includes("/api/demo/reset"))).toBe(true);
    expect(calls.some((url) => url.includes("/api/state"))).toBe(true);
  });

  it("approves Hill St, backfills Priya, and keeps pay off the tracker", async () => {
    window.history.pushState({}, "", "/ops");
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Needs review 1/ })).toBeTruthy();
    expect(screen.getByText("814 Hill St")).toBeTruthy();
    expect(screen.getByText("Intake: Demo mode · Dispatch: Demo mode")).toBeTruthy();
    expect(screen.getByText(/Large \/ Frat · 60\+ guests · \$648/)).toBeTruthy();
    expect(screen.getByText("Note says about 90 guests, not 25–60.")).toBeTruthy();
    expect(screen.getByText("Note mismatch")).toBeTruthy();
    expect(document.querySelector(".dot")).toBeNull();
    expect(screen.getByRole("img", { name: "Spiffy" }).getAttribute("src")).toBe("/logo.png");
    expect(screen.getByText("Operations")).toBeTruthy();
    expect(screen.getByText("Broken glass by patio")).toBeTruthy();
    expect(screen.getByText("$129.60 each · $28.80/hr")).toBeTruthy();
    expect(roster("John")).toContain("Assigned");
    expect(roster("Priya")).toContain("Bench");
    expect(roster("Devon")).toContain("Off");
    expect(screen.getAllByText("Maya").length).toBeGreaterThan(0);
    expect(document.body.textContent ?? "").not.toContain("callback");

    fireEvent.click(screen.getByRole("button", { name: "Approve & dispatch" }));
    expect(await screen.findByText("Hill St approved and dispatched.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve & dispatch" })).toBeNull();
    expect(screen.getByRole("heading", { name: /Needs review 0/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Simulate drop" }));
    await waitFor(() => {
      expect(roster("John")).toContain("Off");
      expect(roster("Priya")).toContain("Assigned");
      expect(roster("Priya")).toContain("Hill St");
      expect(roster("Sam")).toContain("Bench");
    });
    expect(screen.getByText("Priya replaced John. Arrival window unchanged.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Simulate drop" })).toBeNull();

    const beforeTrack = calls.length;
    fireEvent.click(screen.getByRole("link", { name: "Customer tracker" }));
    expect(await screen.findByRole("heading", { name: /Arriving Sunday, 10:00–10:30 AM/ })).toBeTruthy();
    expect(screen.getByText("Maya · (734) 555-0194")).toBeTruthy();
    expect(screen.getByText("With Dre & Priya")).toBeTruthy();
    expect(screen.getByText("Priya replaced John. Arrival window unchanged.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Call" }).getAttribute("href")).toBe("tel:+17345550194");
    expect(screen.getByRole("link", { name: "Message" }).getAttribute("href")).toBe("sms:+17345550194");
    expect(screen.getByRole("link", { name: /Text dispatch/ }).getAttribute("href")).toBe("sms:+17345550100");
    fireEvent.click(screen.getByRole("button", { name: "Reschedule or cancel" }));
    expect(screen.getByText(/Free cancellation up to 24 hours/)).toBeTruthy();
    const trackerText = document.body.textContent ?? "";
    expect(trackerText).not.toContain("129.60");
    expect(trackerText).not.toContain("28.80");
    expect(trackerText).not.toContain("callback");
    expect(calls.slice(beforeTrack).some((url) => url.includes("/api/state"))).toBe(false);
    expect(calls.slice(beforeTrack).some((url) => url.includes("/api/jobs/job_hill_st"))).toBe(true);

    window.history.pushState({}, "", "/ops");
    window.dispatchEvent(new PopStateEvent("popstate"));
    fireEvent.click(await screen.findByRole("button", { name: "Reset demo" }));
    await waitFor(() => {
      expect(roster("John")).toContain("Assigned");
      expect(roster("Priya")).toContain("Bench");
    });
    expect(roster("Maya")).toContain("Assigned");
    expect(roster("Dre")).toContain("Assigned");
  });

  it("holds a job without dispatching it", async () => {
    window.history.pushState({}, "", "/ops");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Hold" }));
    expect(await screen.findByText("On hold")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Needs review 0/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve & dispatch" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hold" })).toBeNull();
    expect(roster("John")).toContain("Assigned");
  });

  it("updates the tracker in place when the bench fills in", async () => {
    window.history.pushState({}, "", "/track/job_hill_st");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Waiting for review" })).toBeTruthy();
    expect(screen.getByText("With John & Dre")).toBeTruthy();
    expect(screen.getByText("Maya · (734) 555-0194")).toBeTruthy();
    expect(screen.queryByText("129.60")).toBeNull();
    const dropped = await nativeFetch(`${base}/api/jobs/job_hill_st/simulate-drop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cleanerId: "john" }),
    });
    expect(dropped.ok).toBe(true);
    window.dispatchEvent(new Event("focus"));
    expect(await screen.findByText("With Dre & Priya")).toBeTruthy();
    expect(screen.getByText("Priya replaced John. Arrival window unchanged.")).toBeTruthy();
    expect(screen.getByText("10:00–10:30 AM")).toBeTruthy();
    expect(screen.queryByText("Loading your booking.")).toBeNull();
    expect(calls.every((url) => !url.includes("/api/state"))).toBe(true);
    expect((document.body.textContent ?? "").includes("callback")).toBe(false);
  });

  it("tells the customer when a tracked demo was reset", async () => {
    window.history.pushState({}, "", "/track/job_missing");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "This demo was reset. Start a new booking." })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Start a new booking" }));
    expect(window.location.pathname).toBe("/");
  });

  it("lists a new inquiry beside the Sunday job", async () => {
    const created = await nativeFetch(`${base}/api/inquiries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        note: "Need the living room picked up after a small get-together.",
        homeSize: "apartment",
        guestTier: "<25",
        address: "500 Packard St, Ann Arbor",
      }),
    });
    expect(created.ok).toBe(true);
    window.history.pushState({}, "", "/ops");
    render(<App />);
    expect(await screen.findByText("814 Hill St")).toBeTruthy();
    expect(screen.getByText("500 Packard St")).toBeTruthy();
  });
});

function roster(name: string): string {
  const row = screen.getByText(name).closest(".roster-row");
  if (!row) throw new Error(`Missing roster row for ${name}`);
  return row.textContent ?? "";
}
