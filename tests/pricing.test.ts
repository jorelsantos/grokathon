import { describe, expect, it } from "vitest";

import { interpretIntake, parseNote, reviewFor } from "../domain/intake.ts";
import { priceQuote } from "../domain/rateCard.ts";
import { CANCEL_POLICY, type AddOnId, type GuestTier, type HomeSize } from "../domain/types.ts";

const CELLS: Array<[HomeSize, GuestTier, number, number, number, number]> = [
  ["apartment", "<25", 16900, 1, 150, 4056],
  ["apartment", "25-60", 21900, 1, 150, 5256],
  ["apartment", "60+", 27900, 1, 150, 6696],
  ["house", "<25", 29900, 2, 210, 2563],
  ["house", "25-60", 34900, 2, 210, 2991],
  ["house", "60+", 42900, 2, 210, 3677],
  ["large_frat", "<25", 37900, 2, 240, 2843],
  ["large_frat", "25-60", 47900, 2, 240, 3593],
  ["large_frat", "60+", 59900, 3, 240, 2995],
];

describe("rate card", () => {
  it("prices every home size and guest tier at a 60 percent crew split", () => {
    const hourly = CELLS.map((cell) => cell[5]);
    expect(Math.min(...hourly)).toBe(2563);
    expect(Math.max(...hourly)).toBe(6696);

    for (const [home, tier, priceCents, cleaners, minutes, hourlyCents] of CELLS) {
      const quote = priceQuote(home, tier, []);
      const crewCents = Math.round((priceCents * 60) / 100);
      expect(quote.baseCents).toBe(priceCents);
      expect(quote.totalCents).toBe(priceCents);
      expect(quote.cleanerCount).toBe(cleaners);
      expect(quote.durationMinutes).toBe(minutes);
      expect(quote.crewCents).toBe(crewCents);
      expect(quote.perCleanerCents).toBe(crewCents / cleaners);
      expect(quote.hourlyCents).toBe(hourlyCents);
      expect(quote.included).toEqual(["Bagging trash to the curb bins"]);
    }
  });

  it("adds dishes and the fridge without a pay floor and without extra cleaners", () => {
    const dishes = priceQuote("apartment", "60+", ["dishes_kitchen"]);
    expect(dishes.addOnCents).toBe(4900);
    expect(dishes.totalCents).toBe(32800);
    expect(dishes.durationMinutes).toBe(180);
    expect(dishes.cleanerCount).toBe(1);
    expect(dishes.crewCents).toBe(Math.round((32800 * 60) / 100));

    const dishesOnly = priceQuote("large_frat", "60+", ["dishes_kitchen"]);
    expect(dishesOnly.totalCents).toBe(64800);
    expect(dishesOnly.durationMinutes).toBe(270);
    expect(dishesOnly.cleanerCount).toBe(3);
    expect(dishesOnly.crewCents).toBe(38880);
    expect(dishesOnly.perCleanerCents).toBe(12960);
    expect(dishesOnly.hourlyCents).toBe(2880);

    const both: AddOnId[] = ["dishes_kitchen", "inside_fridge"];
    const quote = priceQuote("large_frat", "60+", both);
    expect(quote.totalCents).toBe(68700);
    expect(quote.durationMinutes).toBe(300);
    expect(quote.cleanerCount).toBe(3);
    expect(quote.crewCents).toBe(41220);
    expect(quote.lines.map((line) => line.label)).toEqual([
      "Large / Frat, 60+ guests",
      "Dishes & kitchen reset",
      "Inside fridge",
    ]);
  });

  it("keeps the published cancellation line", () => {
    expect(CANCEL_POLICY).toBe(
      "Free cancellation up to 24 hours before arrival, 50% fee inside 24 hours, non-refundable once dispatched.",
    );
  });
});

describe("guest count and safety", () => {
  it("quotes the higher of the clicked tier and the count in the note", () => {
    const bumped = interpretIntake({
      note: "Throwing a ~90-person house party. About 90 people are coming.",
      homeSize: "large_frat",
      requestedTier: "25-60",
      addOns: ["dishes_kitchen"],
      assessment: parseNote("Throwing a ~90-person house party. About 90 people are coming."),
      intakeFailed: false,
    });
    expect(bumped.guestCount).toBe(90);
    expect(bumped.guestTier).toBe("60+");
    expect(bumped.bumpMessage).toBe("Your note mentioned about 90 guests, so we quoted the 60+ tier.");
    expect(bumped.guestReviewNote).toBe("Note says about 90 guests, not 25-60.");
    expect(bumped.quote.totalCents).toBe(64800);

    const around = interpretIntake({
      note: "around 75 guests",
      homeSize: "house",
      requestedTier: "<25",
      addOns: [],
      assessment: parseNote("around 75 guests"),
      intakeFailed: false,
    });
    expect(around.bumpMessage).toBe("Your note mentioned around 75 guests, so we quoted the 60+ tier.");

    const friends = interpretIntake({
      note: "40 friends stayed over",
      homeSize: "apartment",
      requestedTier: "<25",
      addOns: [],
      assessment: parseNote("40 friends stayed over"),
      intakeFailed: false,
    });
    expect(friends.guestTier).toBe("25-60");
    expect(friends.bumpMessage).toBe("Your note mentioned 40 guests, so we quoted the 25-60 tier.");

    const stays = interpretIntake({
      note: "40 friends",
      homeSize: "large_frat",
      requestedTier: "60+",
      addOns: [],
      assessment: parseNote("40 friends"),
      intakeFailed: false,
    });
    expect(stays.guestTier).toBe("60+");
    expect(stays.bumpMessage).toBeNull();

    const boundary = interpretIntake({
      note: "60 guests",
      homeSize: "house",
      requestedTier: "25-60",
      addOns: [],
      assessment: parseNote("60 guests"),
      intakeFailed: false,
    });
    expect(boundary.guestTier).toBe("25-60");
    expect(boundary.bumpMessage).toBeNull();

    const sixtyOne = interpretIntake({
      note: "61 guests",
      homeSize: "house",
      requestedTier: "25-60",
      addOns: [],
      assessment: parseNote("61 guests"),
      intakeFailed: false,
    });
    expect(sixtyOne.guestTier).toBe("60+");
  });

  it("ignores street numbers and clock times", () => {
    const parsed = parseNote("814 Hill St at 10am with 40 friends");
    expect(parsed.guestCount).toBe(40);
    expect(parsed.guestPhrase).toBe("40 guests");
  });

  it("gives the crew a heads-up for glass and heavy trash, and pauses for the rest", () => {
    const glass = interpretIntake({
      note: "some broken glass by the patio",
      homeSize: "apartment",
      requestedTier: "<25",
      addOns: [],
      assessment: parseNote("some broken glass by the patio"),
      intakeFailed: false,
    });
    expect(glass.headsUp).toEqual(["broken_glass"]);
    expect(glass.pauseHazards).toEqual([]);
    expect(glass.review.required).toBe(false);
    expect(glass.crewNote).toBe("Broken glass by patio");

    const trash = interpretIntake({
      note: "heavy trash in the yard",
      homeSize: "apartment",
      requestedTier: "<25",
      addOns: [],
      assessment: parseNote("heavy trash in the yard"),
      intakeFailed: false,
    });
    expect(trash.headsUp).toEqual(["heavy_trash"]);
    expect(trash.review.required).toBe(false);

    for (const note of ["vomit in the hall", "bodily fluids", "biohazard bags", "sewage in the basement", "flooding", "mold on the wall", "unsafe to enter"]) {
      const paused = interpretIntake({
        note,
        homeSize: "apartment",
        requestedTier: "<25",
        addOns: [],
        assessment: parseNote(note),
        intakeFailed: false,
      });
      expect(paused.pauseHazards.length).toBeGreaterThan(0);
      expect(paused.review.required).toBe(true);
      if (paused.review.required) expect(paused.review.reasons).toContain("pause_hazard");
    }
  });

  it("holds every large home, every quote over $400, and a missed live intake", () => {
    const large = reviewFor({ homeSize: "large_frat", totalCents: 37900, pause: false, intakeFailed: false });
    expect(large.required).toBe(true);
    if (large.required) expect(large.reasons).toEqual(["large_home"]);

    const exact = reviewFor({ homeSize: "house", totalCents: 40000, pause: false, intakeFailed: false });
    expect(exact.required).toBe(false);

    const over = reviewFor({ homeSize: "house", totalCents: 40001, pause: false, intakeFailed: false });
    expect(over.required).toBe(true);

    const dishesOnly = priceQuote("house", "25-60", ["dishes_kitchen"]);
    expect(dishesOnly.totalCents).toBe(39800);
    expect(reviewFor({ homeSize: "house", totalCents: dishesOnly.totalCents, pause: false, intakeFailed: false }).required).toBe(false);

    const both = priceQuote("house", "25-60", ["dishes_kitchen", "inside_fridge"]);
    expect(both.totalCents).toBe(43700);
    const priced = reviewFor({ homeSize: "house", totalCents: both.totalCents, pause: false, intakeFailed: false });
    expect(priced.required).toBe(true);
    if (priced.required) expect(priced.reasons).toContain("price_over_400");

    const timedOut = reviewFor({ homeSize: "apartment", totalCents: 16900, pause: false, intakeFailed: true });
    expect(timedOut.required).toBe(true);
    if (timedOut.required) expect(timedOut.reasons).toEqual(["intake_timeout"]);
  });

  it("suggests the kitchen add-on without charging for it", () => {
    const parsed = parseNote("the kitchen is gonna be rough");
    expect(parsed.suggestedAddOns).toEqual(["dishes_kitchen"]);
    const quote = priceQuote("apartment", "<25", []);
    expect(quote.totalCents).toBe(16900);
  });
});
