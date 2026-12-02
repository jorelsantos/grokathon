import { crewPayCents, hourlyCents } from "./money.ts";
import {
  addOnLabel,
  homeLabel,
  TRASH_TO_CURB,
  type AddOnId,
  type GuestTier,
  type HomeSize,
  type Quote,
} from "./types.ts";

type Cell = {
  priceCents: number;
  cleaners: number;
  durationMinutes: number;
};

const RATE_CARD: Record<HomeSize, Record<GuestTier, Cell>> = {
  apartment: {
    "<25": { priceCents: 16_900, cleaners: 1, durationMinutes: 150 },
    "25-60": { priceCents: 21_900, cleaners: 1, durationMinutes: 150 },
    "60+": { priceCents: 27_900, cleaners: 1, durationMinutes: 150 },
  },
  house: {
    "<25": { priceCents: 29_900, cleaners: 2, durationMinutes: 210 },
    "25-60": { priceCents: 34_900, cleaners: 2, durationMinutes: 210 },
    "60+": { priceCents: 42_900, cleaners: 2, durationMinutes: 210 },
  },
  large_frat: {
    "<25": { priceCents: 37_900, cleaners: 2, durationMinutes: 240 },
    "25-60": { priceCents: 47_900, cleaners: 2, durationMinutes: 240 },
    "60+": { priceCents: 59_900, cleaners: 3, durationMinutes: 240 },
  },
};

const ADD_ON_PRICE: Record<AddOnId, { priceCents: number; extraMinutes: number }> = {
  dishes_kitchen: { priceCents: 4_900, extraMinutes: 30 },
  inside_fridge: { priceCents: 3_900, extraMinutes: 30 },
};

export function rateCell(homeSize: HomeSize, guestTier: GuestTier): Cell {
  return RATE_CARD[homeSize][guestTier];
}

export function addOnRate(id: AddOnId): { priceCents: number; extraMinutes: number } {
  return ADD_ON_PRICE[id];
}

export function priceQuote(homeSize: HomeSize, guestTier: GuestTier, addOns: readonly AddOnId[]): Quote {
  const cell = rateCell(homeSize, guestTier);
  const lines = [
    {
      label: `${homeLabel(homeSize)}, ${guestTier} guests`,
      amountCents: cell.priceCents,
    },
  ];
  let addOnCents = 0;
  let extraMinutes = 0;
  for (const id of addOns) {
    const addOn = ADD_ON_PRICE[id];
    addOnCents += addOn.priceCents;
    extraMinutes += addOn.extraMinutes;
    lines.push({ label: addOnLabel(id), amountCents: addOn.priceCents });
  }
  const totalCents = cell.priceCents + addOnCents;
  const paidCrew = crewPayCents(totalCents);
  const perCleanerCents = Math.round(paidCrew / cell.cleaners);
  const durationMinutes = cell.durationMinutes + extraMinutes;
  return {
    baseCents: cell.priceCents,
    addOnCents,
    totalCents,
    crewCents: paidCrew,
    perCleanerCents,
    hourlyCents: hourlyCents(perCleanerCents, durationMinutes),
    cleanerCount: cell.cleaners,
    durationMinutes,
    lines,
    included: [TRASH_TO_CURB],
  };
}
