// @vitest-environment jsdom

import http from "node:http";
import type { AddressInfo } from "node:net";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(screen.getByRole("alert").textContent).toBe("Describe the place and the party.");
    expect(calls.some((url) => url.includes("/api/"))).toBe(false);
  });

  it("quotes the Hill St sample, shows the bump, and confirms", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Try sample/ }));
    expect(textbox(/Describe the party/).value).toContain("~90-person");
    expect(textbox("Address").value).toBe("814 Hill St, Ann Arbor");
    expect(screen.getByRole("button", { name: "Large / Frat" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: guestLabel("25-60") }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "10:00 AM" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Dishes & kitchen reset/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Add-ons & photos/ }).getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(await screen.findByText("Your note mentioned about 90 guests, so we quoted the 60+ tier.")).toBeTruthy();
    expect(screen.getByText("Our team reviews large houses before confirming.")).toBeTruthy();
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
    expect(screen.getByRole("button", { name: guestLabel("25-60") }).getAttribute("aria-pressed")).toBe("true");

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
    expect(await screen.findByRole("heading", { name: "We have this booking." })).toBeTruthy();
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
    fireEvent.click(screen.getByRole("button", { name: "11:00 AM" }));
    const input = document.querySelector("input[type=file]") as HTMLInputElement;
    const file = new File(["hello"], "patio.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    fireEvent.change(input);
    expect(screen.getByText(/patio\.jpg/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Get instant quote" }));
    expect(await screen.findByLabelText("$169 flat price")).toBeTruthy();
    expect(screen.queryByText(/quoted the/)).toBeNull();
    expect(screen.getByText("1 cleaner · about 2.5 hours")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByRole("heading", { name: "You're booked." })).toBeTruthy();
    expect(screen.getByText("500 Packard St, Ann Arbor")).toBeTruthy();
    expect(calls.some((url) => url.includes("/api/state"))).toBe(false);
  });

  it("keeps the Sunday roster on the ops board", async () => {
    window.history.pushState({}, "", "/ops");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Sunday crew" })).toBeTruthy();
    expect(await screen.findByText("Maya")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset demo" }));
    expect(await screen.findByText("John")).toBeTruthy();
    expect(calls.some((url) => url.includes("/api/demo/reset"))).toBe(true);
    expect(calls.some((url) => url.includes("/api/state"))).toBe(true);
  });
});
