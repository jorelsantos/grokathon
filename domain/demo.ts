import { interpretIntake, parseAddOn, parseGuestTier, parseHomeSize, parseNote } from "./intake.ts";
import { routeNote, supplyList } from "./plan.ts";
import {
  ROSTER_IDS,
  isRosterId,
  type AddOnId,
  type Cleaner,
  type DemoState,
  type Job,
  type PhotoMeta,
  type RosterId,
  type SundayStatus,
  type Update,
} from "./types.ts";

type SeedCleaner = Cleaner & { sunday: SundayStatus };

export type SeedJob = {
  id: string;
  note: string;
  address: string;
  preferredWindow: string;
  arrivalWindow: string;
  whenLabel: string;
  homeSize: Job["homeSize"];
  requestedGuestTier: Job["requestedGuestTier"];
  addOns: AddOnId[];
  photos: PhotoMeta[];
  hasPhotos: boolean;
  crewIds: RosterId[];
  leadId: RosterId;
  confirmed: boolean;
  updates: Update[];
};

export type SundaySeed = {
  market: string;
  serviceDate: string;
  serviceDateLabel: string;
  dispatchPhone: string;
  cleaners: SeedCleaner[];
  jobs: SeedJob[];
};

function fail(message: string): { ok: false; error: string } {
  return { ok: false, error: message };
}

function readRecord(
  value: unknown,
  label: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail(`${label} must be an object.`);
  return { ok: true, value: value as Record<string, unknown> };
}

function readText(source: Record<string, unknown>, key: string, max: number): string | { ok: false; error: string } {
  const value = source[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    return fail(`${key} must be a short string.`);
  }
  return value;
}

export function parseSeed(input: unknown): { ok: true; seed: SundaySeed } | { ok: false; error: string } {
  const rootResult = readRecord(input, "Seed");
  if (!rootResult.ok) return rootResult;
  const root = rootResult.value;
  const market = readText(root, "market", 80);
  if (typeof market !== "string") return market;
  const serviceDate = readText(root, "serviceDate", 20);
  if (typeof serviceDate !== "string") return serviceDate;
  const serviceDateLabel = readText(root, "serviceDateLabel", 40);
  if (typeof serviceDateLabel !== "string") return serviceDateLabel;
  const dispatchPhone = readText(root, "dispatchPhone", 40);
  if (typeof dispatchPhone !== "string") return dispatchPhone;
  if (!Array.isArray(root.cleaners) || root.cleaners.length !== ROSTER_IDS.length) {
    return fail("The seed roster must list the ten employed cleaners.");
  }

  const cleaners: SeedCleaner[] = [];
  for (let index = 0; index < root.cleaners.length; index += 1) {
    const expected = ROSTER_IDS[index];
    if (!expected) return fail("The seed roster is missing a cleaner.");
    const rowResult = readRecord(root.cleaners[index], expected);
    if (!rowResult.ok) return rowResult;
    const row = rowResult.value;
    if (row.id !== expected) return fail(`Cleaner ${expected} is out of roster order.`);
    const name = readText(row, "name", 40);
    if (typeof name !== "string") return name;
    const phone = row.phone;
    if (phone !== null && (typeof phone !== "string" || phone.length > 40)) return fail(`${expected} has a bad phone.`);
    const sunday = row.sunday;
    if (sunday !== "assigned" && sunday !== "bench" && sunday !== "off") {
      return fail(`${expected} needs a Sunday status.`);
    }
    cleaners.push({ id: expected, name, phone, sunday });
  }

  if (!Array.isArray(root.jobs)) return fail("The seed needs a jobs list.");
  const jobs: SeedJob[] = [];
  for (const item of root.jobs) {
    const rowResult = readRecord(item, "Job");
    if (!rowResult.ok) return rowResult;
    const row = rowResult.value;
    const id = readText(row, "id", 40);
    if (typeof id !== "string") return id;
    const note = readText(row, "note", 2000);
    if (typeof note !== "string") return note;
    const address = readText(row, "address", 200);
    if (typeof address !== "string") return address;
    const preferredWindow = readText(row, "preferredWindow", 120);
    if (typeof preferredWindow !== "string") return preferredWindow;
    const arrivalWindow = readText(row, "arrivalWindow", 40);
    if (typeof arrivalWindow !== "string") return arrivalWindow;
    const whenLabel = readText(row, "whenLabel", 80);
    if (typeof whenLabel !== "string") return whenLabel;
    const homeSize = parseHomeSize(row.homeSize);
    if (!homeSize) return fail(`${id} has an unknown home size.`);
    const requestedGuestTier = parseGuestTier(row.requestedGuestTier);
    if (!requestedGuestTier) return fail(`${id} has an unknown guest tier.`);
    if (!Array.isArray(row.addOns)) return fail(`${id} add-ons must be a list.`);
    const addOns: AddOnId[] = [];
    for (const addOn of row.addOns) {
      const parsed = parseAddOn(addOn);
      if (!parsed || addOns.includes(parsed)) return fail(`${id} has an unknown add-on.`);
      addOns.push(parsed);
    }
    if (!Array.isArray(row.photos)) return fail(`${id} photos must be a list.`);
    const photos: PhotoMeta[] = [];
    for (const photo of row.photos) {
      const photoResult = readRecord(photo, "Photo");
      if (!photoResult.ok) return photoResult;
      const photoRow = photoResult.value;
      const photoName = readText(photoRow, "name", 80);
      if (typeof photoName !== "string") return photoName;
      const contentType = photoRow.contentType;
      if (contentType !== null && (typeof contentType !== "string" || contentType.length > 80)) {
        return fail(`${id} has a bad photo type.`);
      }
      photos.push({ name: photoName, contentType });
    }
    if (typeof row.hasPhotos !== "boolean") return fail(`${id} needs a photo flag.`);
    if (!Array.isArray(row.crewIds) || row.crewIds.length === 0) return fail(`${id} needs a crew.`);
    const crewIds: RosterId[] = [];
    for (const crewId of row.crewIds) {
      if (typeof crewId !== "string" || !isRosterId(crewId) || crewIds.includes(crewId)) {
        return fail(`${id} has a bad crew id.`);
      }
      crewIds.push(crewId);
    }
    if (typeof row.leadId !== "string" || !isRosterId(row.leadId) || !crewIds.includes(row.leadId)) {
      return fail(`${id} needs a lead from its crew.`);
    }
    if (typeof row.confirmed !== "boolean") return fail(`${id} needs a confirmed flag.`);
    if (!Array.isArray(row.updates)) return fail(`${id} updates must be a list.`);
    const updates: Update[] = [];
    for (const update of row.updates) {
      const updateResult = readRecord(update, "Update");
      if (!updateResult.ok) return updateResult;
      const updateRow = updateResult.value;
      const at = readText(updateRow, "at", 40);
      if (typeof at !== "string") return at;
      const label = readText(updateRow, "label", 20);
      if (typeof label !== "string") return label;
      const text = readText(updateRow, "text", 180);
      if (typeof text !== "string") return text;
      updates.push({ at, label, text });
    }
    jobs.push({
      id,
      note,
      address,
      preferredWindow,
      arrivalWindow,
      whenLabel,
      homeSize,
      requestedGuestTier,
      addOns,
      photos,
      hasPhotos: row.hasPhotos,
      crewIds,
      leadId: row.leadId,
      confirmed: row.confirmed,
      updates,
    });
  }

  return {
    ok: true,
    seed: { market, serviceDate, serviceDateLabel, dispatchPhone, cleaners, jobs },
  };
}

export function buildDemoState(seed: SundaySeed, tokenFor: (jobId: string) => string): DemoState {
  const cleaners = seed.cleaners.map((cleaner) => ({ ...cleaner }));
  const jobs = seed.jobs.map((seedJob) => {
    const interpreted = interpretIntake({
      note: seedJob.note,
      homeSize: seedJob.homeSize,
      requestedTier: seedJob.requestedGuestTier,
      addOns: seedJob.addOns,
      assessment: parseNote(seedJob.note),
      intakeFailed: false,
    });
    if (interpreted.quote.cleanerCount !== seedJob.crewIds.length) {
      throw new Error(
        `Seed job ${seedJob.id} lists ${seedJob.crewIds.length} cleaners and the rate card needs ${interpreted.quote.cleanerCount}.`,
      );
    }
    const lead = cleaners.find((cleaner) => cleaner.id === seedJob.leadId);
    if (!lead) throw new Error(`Seed job ${seedJob.id} has no lead.`);
    const createdAt = seedJob.updates[0]?.at ?? `${seed.serviceDate}T15:00:00.000Z`;
    const job: Job = {
      id: seedJob.id,
      callbackToken: tokenFor(seedJob.id),
      idempotencyKey: null,
      createdAt,
      note: seedJob.note,
      address: seedJob.address,
      preferredWindow: seedJob.preferredWindow,
      arrivalWindow: seedJob.arrivalWindow,
      whenLabel: seedJob.whenLabel,
      homeSize: seedJob.homeSize,
      requestedGuestTier: seedJob.requestedGuestTier,
      guestTier: interpreted.guestTier,
      guestCount: interpreted.guestCount,
      guestPhrase: interpreted.guestPhrase,
      bumpMessage: interpreted.bumpMessage,
      guestReviewNote: interpreted.guestReviewNote,
      addOns: [...seedJob.addOns],
      suggestedAddOns: interpreted.suggestedAddOns,
      photos: seedJob.photos.map((photo) => ({ ...photo })),
      hasPhotos: seedJob.hasPhotos,
      quote: interpreted.quote,
      headsUp: interpreted.headsUp,
      pauseHazards: interpreted.pauseHazards,
      review: interpreted.review,
      confirmed: seedJob.confirmed,
      dispatchLocked: false,
      crewIds: [...seedJob.crewIds],
      leadId: seedJob.leadId,
      supplies: supplyList(interpreted.headsUp, seedJob.addOns),
      routeNote: routeNote({
        address: seedJob.address,
        arrivalWindow: seedJob.arrivalWindow,
        crewNote: interpreted.crewNote,
        addOns: seedJob.addOns,
        leadName: lead.name,
        cleanerCount: seedJob.crewIds.length,
      }),
      crewNote: interpreted.crewNote,
      updates: seedJob.updates.map((update) => ({ ...update })),
      automation: { intake: "not_wired", dispatch: "not_wired" },
      serviceDate: seed.serviceDate,
      progress: null,
      payout: null,
    };
    return job;
  });

  const day = {} as Record<RosterId, SundayStatus>;
  for (const cleaner of cleaners) day[cleaner.id] = cleaner.sunday;
  const assigned = new Set(jobs.flatMap((job) => job.crewIds));
  for (const cleaner of cleaners) {
    const onJob = assigned.has(cleaner.id);
    if (day[cleaner.id] === "assigned" && !onJob) {
      throw new Error(`${cleaner.name} is marked assigned and is not on a job.`);
    }
    if (day[cleaner.id] !== "assigned" && onJob) {
      throw new Error(`${cleaner.name} is on a job and is not marked assigned.`);
    }
  }

  return {
    market: seed.market,
    serviceDate: seed.serviceDate,
    serviceDateLabel: seed.serviceDateLabel,
    dispatchPhone: seed.dispatchPhone,
    cleaners: cleaners.map(({ id, name, phone }) => ({ id, name, phone })),
    roster: { [seed.serviceDate]: day },
    jobs,
  };
}
