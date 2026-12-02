import { describe, expect, it } from "vitest";

import { ANCHOR_SERVICE_DATE, SERVICE_DATE_COUNT, defaultServiceDate, serviceDatesFrom } from "../domain/dates.ts";
import { CANCEL_POLICY } from "../domain/types.ts";
import { parseCustomerJob } from "../client/src/customer/api.ts";
import {
  APARTMENT_DEMO_LABEL,
  APARTMENT_NOTE,
  ARRIVALS,
  FRAT_DEMO_LABEL,
  FRAT_NOTE,
  SAMPLE_NOTE,
  appendPhotos,
  apartmentDemo,
  bookingFacts,
  companionLine,
  crewLine,
  dialHref,
  displayQuote,
  draftFromJob,
  fratDemo,
  guestLabel,
  guestTierHint,
  homeGuestLine,
  inquiryFromJob,
  inquiryGap,
  intakeStatusLine,
  nextQuotePhase,
  noticeLines,
  preferredWindowFromJob,
  rollCents,
  selectedAddOns,
  tierBumpLine,
  toWire,
  toggleMode,
  trackHeadline,
  trackStep,
  whenLine,
  type CustomerJob,
} from "../client/src/customer/model.ts";
import { checkAddress, confirmLine } from "../domain/address.ts";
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
    guestCount: 90,
    guestPhrase: "about 90 guests",
    intakeCheck: "demo",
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
    serviceDate: "2026-12-06",
    serviceDateLabel: "Sunday, Dec 6",
    crewNote: "Broken glass by patio",
    crew: [],
    updates: [],
    dispatchPhone: "(734) 555-0100",
    ...overrides,
  };
}

describe("routes", () => {
  it("maps the customer and ops paths", () => {
    expect(routeFromPath("/")).toEqual({ name: "inquiry" });
    expect(routeFromPath("/ops")).toEqual({ name: "ops" });
    expect(routeFromPath("/crew")).toEqual({ name: "ops" });
    expect(routeFromPath("/crew/")).toEqual({ name: "ops" });
    expect(routeFromPath("/quote/job_abc/")).toEqual({ name: "quote", jobId: "job_abc" });
    expect(routeFromPath("/track/job%20a")).toEqual({ name: "track", jobId: "job a" });
    expect(routeFromPath("/missing")).toEqual({ name: "inquiry" });
  });
});

describe("inquiry draft", () => {
  it("fills the Hill St sample and suggests the kitchen add-on", () => {
    const draft = fratDemo();
    expect(FRAT_DEMO_LABEL).toBe("Demo: 90-guest frat house");
    expect(inquiryGap(draft)).toBeNull();
    expect(draft.note).toBe(FRAT_NOTE);
    expect(draft.address).toBe("814 Hill St");
    expect(draft.homeSize).toBe("large_frat");
    expect(draft.guestTier).toBe("60+");
    expect(draft.arrivalId).toBe("10");
    expect(draft.serviceDate).toBe(defaultServiceDate(new Date()));
    expect(selectedAddOns(draft.note, draft.modes)).toEqual(["dishes_kitchen"]);
    expect(toWire(draft)?.preferredWindow).toBe("10:00 AM");
    expect(toWire(draft)?.address).toBe("814 Hill St, Ann Arbor, MI");
    expect(toWire(draft)?.addOns).toEqual(["dishes_kitchen"]);
    expect(guestTierHint(draft.note, draft.guestTier)).toBeNull();
  });

  it("fills the Oakland apartment demo with dishes and 15 guests", () => {
    const draft = apartmentDemo();
    expect(APARTMENT_DEMO_LABEL).toBe("Demo: 15-guest apartment");
    expect(draft.note).toBe(APARTMENT_NOTE);
    expect(draft.homeSize).toBe("apartment");
    expect(draft.guestTier).toBe("<25");
    expect(draft.address).toBe("712 Oakland Ave");
    expect(selectedAddOns(draft.note, draft.modes)).toEqual(["dishes_kitchen"]);
    expect(toWire(draft)?.address).toBe("712 Oakland Ave, Ann Arbor, MI");
    expect(guestTierHint(draft.note, draft.guestTier)).toBeNull();
  });

  it("keeps an add-on off after the customer clears it", () => {
    const draft = fratDemo();
    const modes = toggleMode(draft.note, draft.modes, "dishes_kitchen");
    expect(selectedAddOns(draft.note, modes)).toEqual([]);
    expect(selectedAddOns(`${draft.note} kitchen`, modes)).toEqual([]);
  });

  it("names the first missing field", () => {
    expect(inquiryGap(fratDemo())).toBeNull();
    expect(inquiryGap({ ...fratDemo(), note: "  " })).toBe("Describe the place and the party.");
    expect(inquiryGap({ ...fratDemo(), address: "" })).toBe("Add a street number and a street name.");
    expect(inquiryGap({ ...fratDemo(), address: "Oakland Ave" })).toBe("Add a street number and a street name.");
    expect(inquiryGap({ ...fratDemo(), addressConfirmed: false })).toBe("Confirm the service address.");
    expect(toWire({ ...fratDemo(), addressConfirmed: false })).toBeNull();
  });

  it("confirms a street and appends Ann Arbor when the city is missing", () => {
    expect(checkAddress("712")).toEqual({ ready: false, hint: "Add a street number and a street name." });
    expect(checkAddress("712 Oakland Ave")).toEqual({
      ready: true,
      serviceAddress: "712 Oakland Ave, Ann Arbor, MI",
    });
    expect(confirmLine("712 Oakland Ave, Ann Arbor, MI")).toBe("Confirm service address: 712 Oakland Ave, Ann Arbor, MI");
    expect(checkAddress("814 Hill St, Ann Arbor")).toEqual({
      ready: true,
      serviceAddress: "814 Hill St, Ann Arbor, MI",
    });
    expect(checkAddress("500 Packard St, Ann Arbor, MI")).toEqual({
      ready: true,
      serviceAddress: "500 Packard St, Ann Arbor, MI",
    });
  });

  it("offers the next 14 days and keeps Sunday Dec 6 while it is inside that window", () => {
    const now = new Date("2026-12-02T16:00:00.000Z");
    const dates = serviceDatesFrom(now);
    expect(SERVICE_DATE_COUNT).toBe(14);
    expect(dates).toHaveLength(14);
    expect(dates[0]).toBe("2026-12-02");
    expect(dates[13]).toBe("2026-12-15");
    expect(defaultServiceDate(now)).toBe(ANCHOR_SERVICE_DATE);
    expect(ARRIVALS.map((item) => item.label)).toEqual([
      "9:00–9:30 AM",
      "10:00–10:30 AM",
      "11:00–11:30 AM",
      "12:00–12:30 PM",
      "1:00–1:30 PM",
    ]);
    expect(ARRIVALS.map((item) => item.preferred)).toEqual(["9:00 AM", "10:00 AM", "11:00 AM", "12:00 PM", "1:00 PM"]);
  });

  it("shows a switch when the note is a higher guest tier than the bubble", () => {
    const hint = guestTierHint(FRAT_NOTE, "<25");
    expect(hint).toEqual({
      tier: "60+",
      message: "Your note mentions ~90 guests, which quotes at the 60+ tier.",
      action: "Switch to 60+",
    });
    expect(guestTierHint(FRAT_NOTE, "60+")).toBeNull();
    expect(guestTierHint("Dinner for 15 guests.", "<25")).toBeNull();
    expect(
      tierBumpLine({
        requestedGuestTier: "<25",
        guestTier: "60+",
        guestCount: 90,
        guestPhrase: "about 90 guests",
      }),
    ).toBe("Selected: Under 25 · Note mentions ~90 · Quoted: 60+ tier");
    expect(tierBumpLine(job())).toBe("Selected: 25–60 · Note mentions ~90 · Quoted: 60+ tier");
    expect(tierBumpLine({ ...job(), requestedGuestTier: "60+" })).toBeNull();
    expect(intakeStatusLine("waiting")).toBe("Grok Bot is checking your note…");
    expect(intakeStatusLine("checked")).toBe("Checked by Grok Bot");
    expect(intakeStatusLine("demo")).toBeNull();
    expect(intakeStatusLine("local")).toBeNull();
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
    expect(trackHeadline(job())).toBe("Waiting for review");
    expect(trackHeadline(job({ status: "held" }))).toBe("On hold");
    expect(trackHeadline(job({ status: "quoted" }))).toBe("Your quote is saved.");
    expect(trackHeadline(job({ status: "dispatched" }))).toBe("Arriving Sunday, 10:00–10:30 AM");
    expect(trackHeadline(job({ status: "confirmed" }))).toBe("Arriving Sunday, 10:00–10:30 AM");
    expect(trackStep("needs_review")).toBe(-1);
    expect(trackStep("confirmed")).toBe(0);
    expect(trackStep("dispatched")).toBe(1);
    expect(trackStep("on_the_way")).toBe(2);
    expect(trackStep("done")).toBe(3);
    expect(trackHeadline(job({ status: "on_the_way" }))).toBe("On the way, 10:00–10:30 AM");
    expect(trackHeadline(job({ status: "done" }))).toBe("Done Cleanup complete.");
    expect(
      companionLine([
        { name: "Maya", lead: true },
        { name: "John", lead: false },
        { name: "Dre", lead: false },
      ]),
    ).toBe("With John & Dre");
    expect(
      companionLine([
        { name: "Maya", lead: true },
        { name: "Dre", lead: false },
        { name: "Priya", lead: false },
      ]),
    ).toBe("With Dre & Priya");
    expect(dialHref("(734) 555-0194", "tel")).toBe("tel:+17345550194");
    expect(dialHref("(734) 555-0100", "sms")).toBe("sms:+17345550100");
    expect(bookingFacts(job()).map((fact) => `${fact.label}: ${fact.value}`)).toEqual([
      "Address: 814 Hill St, Ann Arbor",
      "Home: Large / Frat · 60+ guests",
      "Price: $648 flat",
      "Add-on: Dishes & kitchen reset",
      "Crew note: Broken glass by patio",
    ]);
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
      serviceDate: "2026-12-06",
      serviceDateLabel: "Sunday, Dec 6",
      crewNote: "Broken glass by patio",
      callback_token: "callback-secret-token-xyz",
      callbackToken: "callback-secret-token-xyz",
      updates: [{ label: "Fri", text: "Booking confirmed.", at: "secret" }],
      crew: [
        { id: "maya", name: "Maya", lead: true, phone: "(734) 555-0194", pay: { perCleaner: "pay-secret-88.88" } },
        { id: "john", name: "John", lead: false, phone: "(734) 555-0199", pay: { perCleaner: "pay-secret-88.88" } },
      ],
      dispatchPhone: "(734) 555-0100",
    };
    const parsed = parseCustomerJob(payload);
    expect(parsed?.addOnIds).toEqual(["dishes_kitchen"]);
    expect(parsed?.crew).toEqual([
      { name: "Maya", lead: true, phone: "(734) 555-0194" },
      { name: "John", lead: false, phone: null },
    ]);
    expect(parsed?.dispatchPhone).toBe("(734) 555-0100");
    expect(parsed?.updates).toEqual([{ label: "Fri", text: "Booking confirmed." }]);
    const text = JSON.stringify(parsed);
    expect(text).not.toContain("callback-secret-token-xyz");
    expect(text).not.toContain("pay-secret-88.88");
    expect(text).not.toContain("555-0199");
    expect(parseCustomerJob({ ...payload, status: "D4" })).toBeNull();
    expect(parseCustomerJob({ ...payload, reviewMessages: ["D4"] })).toBeNull();
    expect(parseCustomerJob({ ...payload, updates: [{ label: "9:12 AM", text: "D4" }] })).toBeNull();
  });
});
