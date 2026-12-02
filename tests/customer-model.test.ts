import { describe, expect, it } from "vitest";

import { CANCEL_POLICY } from "../domain/types.ts";
import { parseCustomerJob } from "../client/src/customer/api.ts";
import {
  SAMPLE_NOTE,
  appendPhotos,
  crewLine,
  displayQuote,
  draftFromJob,
  guestLabel,
  homeGuestLine,
  inquiryFromJob,
  inquiryGap,
  nextQuotePhase,
  noticeLines,
  preferredWindowFromJob,
  rollCents,
  sampleDraft,
  selectedAddOns,
  toWire,
  toggleMode,
  trackHeadline,
  whenLine,
  type CustomerJob,
} from "../client/src/customer/model.ts";
import { routeFromPath } from "../client/src/route.ts";

function job(overrides: Partial<CustomerJob> = {}): CustomerJob {
  return {
    id: "job_1",
    status: "needs_review",
    address: "814 Hill St, Ann Arbor",
    note: SAMPLE_NOTE,
    homeSize: "large_frat",
    guestTier: "60+",
    requestedGuestTier: "25-60",
    addOnIds: ["dishes_kitchen"],
    photos: [],
    quote: {
      totalCents: 64800,
      cleanerCount: 3,
      durationMinutes: 270,
      lines: [
        { label: "Large / Frat, 60+ guests", amount: "599" },
        { label: "Dishes & kitchen reset", amount: "49" },
      ],
    },
    bumpMessage: "Your note mentioned about 90 guests, so we quoted the 60+ tier.",
    reviewMessages: [
      "Our team reviews large houses before confirming.",
      "Our team reviews quotes over $400 before confirming.",
    ],
    cancelPolicy: CANCEL_POLICY,
    arrivalWindow: "10:00–10:30 AM",
    whenLabel: "10:00 AM",
    serviceDateLabel: "Sunday, Dec 6",
    crewNote: "Broken glass by patio",
    ...overrides,
  };
}

describe("routes", () => {
  it("maps the customer and ops paths", () => {
    expect(routeFromPath("/")).toEqual({ name: "inquiry" });
    expect(routeFromPath("/ops")).toEqual({ name: "ops" });
    expect(routeFromPath("/quote/job_abc/")).toEqual({ name: "quote", jobId: "job_abc" });
    expect(routeFromPath("/track/job%20a")).toEqual({ name: "track", jobId: "job a" });
    expect(routeFromPath("/missing")).toEqual({ name: "inquiry" });
  });
});

describe("inquiry draft", () => {
  it("fills the Hill St sample and suggests the kitchen add-on", () => {
    const draft = sampleDraft();
    expect(inquiryGap(draft)).toBeNull();
    expect(draft.address).toBe("814 Hill St, Ann Arbor");
    expect(draft.homeSize).toBe("large_frat");
    expect(draft.guestTier).toBe("25-60");
    expect(draft.arrivalId).toBe("10");
    expect(selectedAddOns(draft.note, draft.modes)).toEqual(["dishes_kitchen"]);
    expect(toWire(draft)?.preferredWindow).toBe("10:00 AM");
    expect(toWire(draft)?.addOns).toEqual(["dishes_kitchen"]);
  });

  it("keeps an add-on off after the customer clears it", () => {
    const draft = sampleDraft();
    const modes = toggleMode(draft.note, draft.modes, "dishes_kitchen");
    expect(selectedAddOns(draft.note, modes)).toEqual([]);
    expect(selectedAddOns(`${draft.note} kitchen`, modes)).toEqual([]);
  });

  it("names the first missing field", () => {
    expect(inquiryGap(sampleDraft())).toBeNull();
    expect(inquiryGap({ ...sampleDraft(), note: "  " })).toBe("Describe the place and the party.");
    expect(inquiryGap({ ...sampleDraft(), address: "" })).toBe("Add the address.");
  });

  it("stores photo names and skips file contents", () => {
    const photos = appendPhotos([], [
      { name: " patio.jpg ", type: "image/jpeg" },
      { name: "data:image/png;base64,aaaa", type: "image/png" },
      ...Array.from({ length: 10 }, (_, index) => ({ name: `p${index}.jpg`, type: "" })),
    ]);
    expect(photos.map((photo) => photo.name)).toEqual(["patio.jpg", "p0.jpg", "p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg", "p5.jpg", "p6.jpg"]);
    expect(photos[0]?.contentType).toBe("image/jpeg");
    expect(photos[1]?.contentType).toBeNull();
  });
});

describe("quote view", () => {
  it("rolls the total in whole dollars and prices a toggled add-on", () => {
    expect(rollCents(64800, 68700, 0)).toBe(64800);
    expect(rollCents(64800, 68700, 1)).toBe(68700);
    expect(rollCents(64800, 68700, 0.5)).toBe(68500);
    const priced = displayQuote(job(), ["dishes_kitchen", "inside_fridge"]);
    expect(priced.totalCents).toBe(68700);
    expect(priced.lines.map((line) => line.amount)).toEqual(["599", "49", "39"]);
    expect(priced.durationMinutes).toBe(300);
    expect(crewLine(priced.cleanerCount, priced.durationMinutes)).toBe("3 cleaners · about 5 hours");
    expect(homeGuestLine("large_frat", "60+")).toBe("Large / Frat · 60+ guests");
    expect(guestLabel("<25")).toBe("Under 25");
  });

  it("shows the guest bump, the review, and the safety line once", () => {
    const lines = noticeLines(job(), 64800);
    expect(lines).toEqual([
      "Your note mentioned about 90 guests, so we quoted the 60+ tier.",
      "Our team reviews large houses before confirming.",
      "Our team reviews quotes over $400 before confirming.",
      "Broken glass by patio.",
    ]);
    const small = noticeLines(
      job({
        homeSize: "apartment",
        reviewMessages: ["Our team reviews quotes over $400 before confirming."],
        bumpMessage: null,
        crewNote: "",
      }),
      16900,
    );
    expect(small).toEqual([]);
  });

  it("formats Sunday morning from the arrival window", () => {
    expect(whenLine(job())).toBe("Sunday, Dec 6 · 10:00 AM");
    expect(preferredWindowFromJob(job())).toBe("10:00 AM");
    const restored = draftFromJob(job(), ["inside_fridge"]);
    expect(restored.guestTier).toBe("25-60");
    expect(restored.arrivalId).toBe("10");
    expect(selectedAddOns(restored.note, restored.modes)).toEqual(["inside_fridge"]);
    expect(inquiryFromJob(job(), ["inside_fridge"]).guestTier).toBe("25-60");
  });

  it("moves Continue to Confirm and back", () => {
    expect(nextQuotePhase("continue", "continue")).toBe("confirm");
    expect(nextQuotePhase("confirm", "back")).toBe("continue");
    expect(nextQuotePhase("confirm", "edit-addons")).toBe("continue");
    expect(trackHeadline("needs_review")).toBe("We have this booking.");
    expect(trackHeadline("dispatched")).toBe("You're booked.");
  });
});

describe("customer payload", () => {
  it("drops pay and the callback token", () => {
    const payload = {
      id: "job_1",
      status: "needs_review",
      address: "814 Hill St, Ann Arbor",
      note: SAMPLE_NOTE,
      homeSize: "large_frat",
      guestTier: "60+",
      requestedGuestTier: "25-60",
      addOns: [{ id: "dishes_kitchen", label: "Dishes & kitchen reset", price: "49" }],
      photos: [],
      quote: {
        total: "648",
        totalCents: 64800,
        cleanerCount: 3,
        durationMinutes: 270,
        lines: [{ label: "Large / Frat, 60+ guests", amount: "599" }],
        perCleaner: "pay-secret-88.88",
        hourly: "pay-secret-88.88",
        crewPay: "pay-secret-88.88",
      },
      bumpMessage: "Your note mentioned about 90 guests, so we quoted the 60+ tier.",
      reviewMessages: ["Our team reviews large houses before confirming."],
      cancelPolicy: CANCEL_POLICY,
      arrivalWindow: "10:00–10:30 AM",
      whenLabel: "10:00 AM",
      serviceDateLabel: "Sunday, Dec 6",
      crewNote: "Broken glass by patio",
      callback_token: "callback-secret-token-xyz",
      callbackToken: "callback-secret-token-xyz",
      crew: [{ name: "Maya", phone: "(734) 555-0194", pay: { perCleaner: "pay-secret-88.88" } }],
      dispatchPhone: "(734) 555-0100",
    };
    const parsed = parseCustomerJob(payload);
    expect(parsed?.addOnIds).toEqual(["dishes_kitchen"]);
    const text = JSON.stringify(parsed);
    expect(text).not.toContain("callback-secret-token-xyz");
    expect(text).not.toContain("pay-secret-88.88");
    expect(text).not.toContain("555-0194");
    expect(text).not.toContain("555-0100");
    expect(parseCustomerJob({ ...payload, status: "D4" })).toBeNull();
    expect(parseCustomerJob({ ...payload, reviewMessages: ["D4"] })).toBeNull();
  });
});
