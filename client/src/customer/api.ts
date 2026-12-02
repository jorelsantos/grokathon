import { parseAddOn, parseGuestTier, parseHomeSize } from "../../../domain/intake.ts";
import { ADD_ON_IDS, type AddOnId, type IntakeCheck } from "../../../domain/types.ts";
import {
  type CustomerJob,
  type CustomerStatus,
  type InquiryWire,
  type PhotoName,
} from "./model.ts";

export type ApiResult =
  | { ok: true; job: CustomerJob }
  | { ok: false; error: string; missing: boolean; aborted: boolean };

export async function postInquiry(body: InquiryWire, signal?: AbortSignal): Promise<ApiResult> {
  return request("/api/inquiries", { method: "POST", body: JSON.stringify(body), signal });
}

export async function getJob(id: string, signal?: AbortSignal): Promise<ApiResult> {
  return request(`/api/jobs/${encodeURIComponent(id)}`, { signal });
}

export async function confirmJob(id: string, signal?: AbortSignal): Promise<ApiResult> {
  return request(`/api/jobs/${encodeURIComponent(id)}/confirm`, {
    method: "POST",
    body: JSON.stringify({ acceptPolicy: true }),
    signal,
  });
}

export function parseCustomerJob(input: unknown): CustomerJob | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const id = shortText(raw.id, 80);
  const status = parseStatus(raw.status);
  const note = boundedText(raw.note, 2000);
  const address = boundedText(raw.address, 200);
  const homeSize = parseHomeSize(raw.homeSize);
  const guestTier = parseGuestTier(raw.guestTier);
  const requestedGuestTier = parseGuestTier(raw.requestedGuestTier);
  const guestCount = parseGuestCount(raw.guestCount);
  const guestPhrase = raw.guestPhrase === null || raw.guestPhrase === undefined ? null : sentence(raw.guestPhrase);
  const intakeCheck = parseIntakeCheck(raw.intakeCheck);
  const addOnIds = parseAddOnIds(raw.addOns);
  const photos = parsePhotos(raw.photos);
  const quote = parseQuote(raw.quote);
  const bumpMessage = raw.bumpMessage === null ? null : sentence(raw.bumpMessage);
  const reviewMessages = parseSentences(raw.reviewMessages);
  const cancelPolicy = sentence(raw.cancelPolicy);
  const arrivalWindow = shortText(raw.arrivalWindow, 80);
  const whenLabel = shortText(raw.whenLabel, 80);
  const serviceDate = shortText(raw.serviceDate, 20);
  const serviceDateLabel = shortText(raw.serviceDateLabel, 40);
  const crewNote = raw.crewNote === "" || raw.crewNote === undefined ? "" : (sentence(raw.crewNote) ?? null);
  const crew = parseCrew(raw.crew);
  const updates = parseUpdates(raw.updates);
  const dispatchPhone = parseDispatchPhone(raw.dispatchPhone);
  if (
    !id ||
    !status ||
    note === null ||
    address === null ||
    !homeSize ||
    !guestTier ||
    !requestedGuestTier ||
    (raw.guestCount !== null && raw.guestCount !== undefined && guestCount === null) ||
    (raw.guestPhrase !== null && raw.guestPhrase !== undefined && !guestPhrase) ||
    !intakeCheck ||
    !addOnIds ||
    !photos ||
    !quote ||
    (raw.bumpMessage !== null && !bumpMessage) ||
    !reviewMessages ||
    !cancelPolicy ||
    !arrivalWindow ||
    !whenLabel ||
    !serviceDate ||
    !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ||
    !serviceDateLabel ||
    crewNote === null ||
    !crew ||
    !updates ||
    dispatchPhone === null
  ) {
    return null;
  }
  return {
    id,
    status,
    address,
    note,
    homeSize,
    guestTier,
    requestedGuestTier,
    guestCount,
    guestPhrase,
    intakeCheck,
    addOnIds,
    photos,
    quote,
    bumpMessage,
    reviewMessages,
    cancelPolicy,
    arrivalWindow,
    whenLabel,
    serviceDate,
    serviceDateLabel,
    crewNote,
    crew,
    updates,
    dispatchPhone,
  };
}

async function request(path: string, init: { method?: string; body?: string; signal?: AbortSignal } = {}): Promise<ApiResult> {
  try {
    const response = await fetch(path, {
      method: init.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      body: init.body,
      signal: init.signal,
    });
    if (init.signal?.aborted) return aborted();
    const payload = await readJson(response);
    if (init.signal?.aborted) return aborted();
    if (!response.ok) return { ok: false, error: messageFrom(payload), missing: response.status === 404, aborted: false };
    const job = parseCustomerJob(jobRecord(payload));
    if (!job) return { ok: false, error: "We couldn't read that booking.", missing: false, aborted: false };
    return { ok: true, job };
  } catch (error) {
    if (isAbort(error) || init.signal?.aborted) return aborted();
    return { ok: false, error: "We couldn't reach Spiffy.", missing: false, aborted: false };
  }
}

function aborted(): ApiResult {
  return { ok: false, error: "", missing: false, aborted: true };
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function jobRecord(payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("job" in payload)) return null;
  return payload.job;
}

function messageFrom(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("error" in payload)) {
    return "Something went wrong on our side.";
  }
  const error = payload.error;
  if (typeof error !== "string" || !error.trim() || !error.includes(" ")) return "Something went wrong on our side.";
  return error.trim();
}

function parseCrew(value: unknown): CustomerJob["crew"] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) return null;
  const crew: CustomerJob["crew"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const raw = item as Record<string, unknown>;
    const name = shortText(raw.name, 40);
    if (!name || typeof raw.lead !== "boolean") return null;
    const phone = parsePhone(raw.phone);
    if (raw.phone !== null && raw.phone !== undefined && raw.phone !== "" && !phone) return null;
    crew.push({ name, lead: raw.lead, phone: raw.lead ? phone : null });
  }
  return crew;
}

function parseUpdates(value: unknown): CustomerJob["updates"] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 40) return null;
  const updates: CustomerJob["updates"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const raw = item as Record<string, unknown>;
    const label = shortText(raw.label, 40);
    const text = sentence(raw.text);
    if (!label || !text) return null;
    updates.push({ label, text });
  }
  return updates;
}

function parseDispatchPhone(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  return shortText(value, 40);
}

function parsePhone(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return shortText(value, 40);
}

function parseGuestCount(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return wholeNumber(value, 0, 10_000);
}

function parseIntakeCheck(value: unknown): IntakeCheck | null {
  switch (value) {
    case undefined:
      return "demo";
    case "waiting":
      return "waiting";
    case "checked":
      return "checked";
    case "local":
      return "local";
    case "demo":
      return "demo";
    default:
      return null;
  }
}

function parseStatus(value: unknown): CustomerStatus | null {
  switch (value) {
    case "quoted":
    case "needs_review":
    case "confirmed":
    case "dispatched":
    case "on_the_way":
    case "done":
    case "held":
      return value;
    default:
      return null;
  }
}

function parseAddOnIds(value: unknown): AddOnId[] | null {
  if (!Array.isArray(value)) return null;
  const ids: AddOnId[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item) || !("id" in item)) return null;
    const id = parseAddOn(item.id);
    if (!id || ids.includes(id)) return null;
    ids.push(id);
  }
  return ADD_ON_IDS.filter((id) => ids.includes(id));
}

function parsePhotos(value: unknown): PhotoName[] | null {
  if (!Array.isArray(value) || value.length > 8) return null;
  const photos: PhotoName[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const photo = item as Record<string, unknown>;
    if (typeof photo.name !== "string" || photo.name.trim().length === 0 || photo.name.length > 80) return null;
    if (photo.contentType !== null && photo.contentType !== undefined && typeof photo.contentType !== "string") return null;
    const contentType = typeof photo.contentType === "string" ? photo.contentType : null;
    photos.push({ name: photo.name.trim(), contentType });
  }
  return photos;
}

function parseQuote(value: unknown): CustomerJob["quote"] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const totalCents = wholeNumber(raw.totalCents, 0, 1_000_000);
  const cleanerCount = wholeNumber(raw.cleanerCount, 1, 10);
  const durationMinutes = wholeNumber(raw.durationMinutes, 30, 24 * 60);
  const lines = parseLines(raw.lines);
  if (totalCents === null || cleanerCount === null || durationMinutes === null || !lines) return null;
  return { totalCents, cleanerCount, durationMinutes, lines };
}

function parseLines(value: unknown): { label: string; amount: string }[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) return null;
  const lines: { label: string; amount: string }[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const line = item as Record<string, unknown>;
    if (typeof line.label !== "string" || typeof line.amount !== "string") return null;
    if (!line.label.trim() || line.label.length > 80 || line.amount.length > 20) return null;
    lines.push({ label: line.label, amount: line.amount });
  }
  return lines;
}

function parseSentences(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const lines: string[] = [];
  for (const item of value) {
    const text = sentence(item);
    if (!text || lines.includes(text)) return null;
    lines.push(text);
  }
  return lines;
}

function sentence(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text.includes(" ") || text.length > 400) return null;
  if (/^[A-Z][A-Z0-9]{0,4}$/.test(text)) return null;
  return text;
}

function shortText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max) return null;
  return text;
}

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length > max) return null;
  return value.trim();
}

function wholeNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) return null;
  return value;
}
