import { isServiceDate } from "../domain/dates.ts";
import { parseAddOn, parseGuestTier, parseHomeSize } from "../domain/intake.ts";
import type { AddOnId, GuestTier, HomeSize, JobProgress, PhotoMeta } from "../domain/types.ts";

export type InquiryInput = {
  note: string;
  homeSize: HomeSize;
  guestTier: GuestTier;
  addOns: AddOnId[];
  photos: PhotoMeta[];
  hasPhotos: boolean;
  address: string;
  preferredWindow: string;
  serviceDate: string | null;
};

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function asRecord(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return input as Record<string, unknown>;
}

function field(body: Record<string, unknown>, camel: string, snake: string): Parsed<unknown> {
  const camelValue = body[camel];
  const snakeValue = body[snake];
  if (camelValue !== undefined && snakeValue !== undefined && JSON.stringify(camelValue) !== JSON.stringify(snakeValue)) {
    return { ok: false, error: `Send ${camel} once.` };
  }
  return { ok: true, value: camelValue !== undefined ? camelValue : snakeValue };
}

export function parseInquiry(input: unknown): Parsed<InquiryInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "Send the inquiry as JSON." };

  const noteField = field(body, "note", "note");
  if (!noteField.ok) return noteField;
  if (typeof noteField.value !== "string") return { ok: false, error: "Add a note about the place." };
  const note = noteField.value.trim();
  if (note.length > 2000) return { ok: false, error: "The note is too long." };

  const homeField = field(body, "homeSize", "home_size");
  if (!homeField.ok) return homeField;
  const homeSize = parseHomeSize(homeField.value);
  if (!homeSize) return { ok: false, error: "Choose a home size." };

  const tierField = field(body, "guestTier", "guest_tier");
  if (!tierField.ok) return tierField;
  const guestTier = parseGuestTier(tierField.value);
  if (!guestTier) return { ok: false, error: "Choose a guest count." };

  const addOnField = field(body, "addOns", "add_ons");
  if (!addOnField.ok) return addOnField;
  const addOnValue = addOnField.value ?? [];
  if (!Array.isArray(addOnValue)) return { ok: false, error: "Add-ons must be a list." };
  const addOns: AddOnId[] = [];
  for (const item of addOnValue) {
    const parsed = parseAddOn(item);
    if (!parsed) return { ok: false, error: "That add-on is not on the rate card." };
    if (!addOns.includes(parsed)) addOns.push(parsed);
  }

  const photoField = field(body, "photos", "photos");
  if (!photoField.ok) return photoField;
  const photos: PhotoMeta[] = [];
  if (photoField.value !== undefined) {
    if (!Array.isArray(photoField.value)) return { ok: false, error: "Photos must be a list of names." };
    if (photoField.value.length > 8) return { ok: false, error: "Send up to 8 photos." };
    for (const item of photoField.value) {
      const photo = asRecord(item);
      if (!photo || typeof photo.name !== "string") return { ok: false, error: "Each photo needs a name." };
      const name = photo.name.trim();
      if (name.length === 0 || name.length > 80 || name.startsWith("data:") || name.includes("base64")) {
        return { ok: false, error: "Send the photo name, not the file." };
      }
      const contentType = photo.contentType ?? photo.content_type ?? null;
      if (contentType !== null && (typeof contentType !== "string" || contentType.length > 80)) {
        return { ok: false, error: "That photo type is not valid." };
      }
      photos.push({ name, contentType });
    }
  }

  const flagField = field(body, "hasPhotos", "has_photos");
  if (!flagField.ok) return flagField;
  if (flagField.value !== undefined && typeof flagField.value !== "boolean") {
    return { ok: false, error: "The photo flag must be true or false." };
  }

  const addressField = field(body, "address", "address");
  if (!addressField.ok) return addressField;
  const address = addressField.value === undefined ? "" : addressField.value;
  if (typeof address !== "string" || address.length > 200) return { ok: false, error: "The address is too long." };

  const windowField = field(body, "preferredWindow", "preferred_window");
  if (!windowField.ok) return windowField;
  const preferredWindow = windowField.value === undefined ? "" : windowField.value;
  if (typeof preferredWindow !== "string" || preferredWindow.length > 120) {
    return { ok: false, error: "The arrival window is too long." };
  }

  const dateField = field(body, "serviceDate", "service_date");
  if (!dateField.ok) return dateField;
  let serviceDate: string | null = null;
  if (dateField.value !== undefined && dateField.value !== null && dateField.value !== "") {
    if (typeof dateField.value !== "string" || !isServiceDate(dateField.value)) {
      return { ok: false, error: "Choose a service date." };
    }
    serviceDate = dateField.value;
  }

  return {
    ok: true,
    value: {
      note,
      homeSize,
      guestTier,
      addOns,
      photos,
      hasPhotos: flagField.value === true || photos.length > 0,
      address: address.trim(),
      preferredWindow: preferredWindow.trim(),
      serviceDate,
    },
  };
}

export function parseIdempotencyKey(value: string | undefined): Parsed<string | null> {
  if (value === undefined || value.trim() === "") return { ok: true, value: null };
  const key = value.trim();
  if (key.length > 200) return { ok: false, error: "The idempotency key is too long." };
  return { ok: true, value: key };
}

export function parseReviewDecision(input: unknown): Parsed<"approve" | "hold"> {
  const body = asRecord(input);
  const decision = body?.decision;
  if (decision === "approve" || decision === "hold") return { ok: true, value: decision };
  return { ok: false, error: "Choose approve or hold." };
}

export function parseProgressStep(input: unknown): Parsed<JobProgress> {
  const body = asRecord(input);
  const step = body?.step;
  if (step === "on_the_way" || step === "done") return { ok: true, value: step };
  return { ok: false, error: "Choose on the way or done." };
}

export function parseDropTarget(input: unknown): Parsed<string> {
  const body = asRecord(input);
  const value = body?.cleanerId ?? body?.cleaner_id ?? body?.name;
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, error: "Name the cleaner who dropped." };
  }
  return { ok: true, value: value.trim() };
}
