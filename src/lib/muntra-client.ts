import { muntraLimitShared, noteMuntraResponse, readSlotCache, reserveMuntraCall, writeSlotCache } from "@/lib/muntra-limit";
import { stockholmDateTime, type MuntraBookingDraft } from "@/lib/muntra-booking";

export type OpenSlot = {
  time: string;
  date: string;
  dtstart: string;
  dtend: string;
  minutes: number;
};

type SlotWindow = {
  from: string;
  to: string;
  slots: OpenSlot[];
  next?: OpenSlot;
};

const busyError = "Bokningen tar emot för många förfrågningar just nu. Vänta en minut eller ring kliniken.";
const slotError = "Tiderna kunde inte hämtas. Försök igen eller ring kliniken.";
const bookError = "Tiden kunde inte bokas. Välj en annan tid eller ring kliniken.";
const uncertainError = "Bokningen kunde inte bekräftas. Ring kliniken innan du försöker igen.";

export function muntraLive() {
  if (process.env.MUNTRA_LIVE !== "1") return false;
  if (process.env.VERCEL && !muntraLimitShared()) return false;
  return true;
}

function baseUrl() {
  return (process.env.MUNTRA_API_BASE?.trim() || "https://api.muntra.com").replace(/\/$/, "");
}

function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function clock(value: string) {
  return value.match(/T(\d{2}:\d{2})/)?.[1] ?? "";
}

function slotFrom(dtstart: string, dtend: string): OpenSlot | null {
  const time = clock(dtstart);
  const date = dtstart.slice(0, 10);
  const minutes = Math.round((new Date(dtend).getTime() - new Date(dtstart).getTime()) / 60000);
  if (!time || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(minutes) || minutes <= 0) return null;
  return { time, date, dtstart, dtend, minutes };
}

async function muntraRequest(path: string, init: RequestInit) {
  if (!(await reserveMuntraCall(true))) return { ok: false as const, error: busyError, uncertain: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${baseUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
      headers: {
        Accept: "application/vnd.api+json, application/json",
        ...(init.body ? { "Content-Type": "application/vnd.api+json" } : {}),
        ...init.headers,
      },
    });
    await noteMuntraResponse(response.status);
    return { ok: true as const, response };
  } catch {
    await noteMuntraResponse("timeout");
    return { ok: false as const, error: uncertainError, uncertain: true };
  } finally {
    clearTimeout(timer);
  }
}

function windowOf(included: Array<{ type?: string; id?: string; attributes?: { dtstart?: string; dtend?: string } }>, ids: string[]) {
  const wanted = new Set(ids);
  const slots: OpenSlot[] = [];
  for (const item of included) {
    if (item.type !== "muntra_free_bookable_slot" || !item.id || !wanted.has(item.id)) continue;
    const slot = slotFrom(item.attributes?.dtstart ?? "", item.attributes?.dtend ?? "");
    if (slot) slots.push(slot);
  }
  slots.sort((a, b) => (a.dtstart < b.dtstart ? -1 : 1));
  return slots;
}

export async function muntraSlots(procedureId: string, newPatient: boolean, from: string) {
  const to = addDays(from, 2);
  const key = `slots:${procedureId}:${newPatient ? "1" : "0"}`;
  const cached = await readSlotCache<SlotWindow>(key);
  if (cached === "down") return { ok: false as const, error: busyError };
  if (cached && from >= cached.from && from <= cached.to) return { ok: true as const, window: cached };
  const locationId = process.env.MUNTRA_CAREGIVER_LOCATION_ID?.trim() || "9436";
  const caregiverId = process.env.MUNTRA_CAREGIVER_ID?.trim() || "2562";
  const params = new URLSearchParams({
    caregiver_id: caregiverId,
    procedure_ids: procedureId,
    new_patient: newPatient ? "true" : "false",
    next_free_slot_period_in_months: "2",
    include: "free_bookable_slots,next_free_bookable_slot",
    dtstart: stockholmDateTime(from, "00:00"),
    dtend: stockholmDateTime(to, "23:59"),
  });
  const result = await muntraRequest(`/api/muntra-caregiver-at-locations?${params}`, { method: "GET" });
  if (!result.ok) return { ok: false as const, error: result.uncertain ? slotError : result.error };
  if (result.response.status === 429 || !result.response.ok) return { ok: false as const, error: result.response.status === 429 ? busyError : slotError };
  let payload: {
    data?: Array<{ id?: string; relationships?: { free_bookable_slots?: { data?: Array<{ id?: string }> }; next_free_bookable_slot?: { data?: { id?: string } } } }>;
    included?: Array<{ type?: string; id?: string; attributes?: { dtstart?: string; dtend?: string } }>;
  };
  try {
    payload = (await result.response.json()) as typeof payload;
  } catch {
    return { ok: false as const, error: slotError };
  }
  const place = (payload.data ?? []).find((item) => item.id === locationId) ?? payload.data?.[0];
  const ids = (place?.relationships?.free_bookable_slots?.data ?? []).map((item) => item.id ?? "").filter(Boolean);
  const nextId = place?.relationships?.next_free_bookable_slot?.data?.id;
  const included = payload.included ?? [];
  const slots = windowOf(included, ids);
  const next = nextId ? windowOf(included, [nextId])[0] : slots[0];
  const window = { from, to, slots, next };
  await writeSlotCache(key, window);
  return { ok: true as const, window };
}

export async function muntraBook(draft: MuntraBookingDraft) {
  const params = new URLSearchParams(draft.booking.query);
  const result = await muntraRequest(`${draft.booking.path}?${params}`, {
    method: "POST",
    body: JSON.stringify(draft.booking.body),
  });
  if (!result.ok) return { ok: false as const, error: result.error, uncertain: result.uncertain };
  if (!result.response.ok) {
    return { ok: false as const, error: result.response.status === 429 ? busyError : bookError, uncertain: result.response.status >= 500 };
  }
  let id = "";
  try {
    const payload = (await result.response.json()) as { data?: { id?: string } };
    id = String(payload.data?.id ?? "");
  } catch {
    id = "";
  }
  return { ok: true as const, id };
}
