"use server";

import { serviceById } from "@/lib/booking-data";
import { muntraLive, muntraSlots, type OpenSlot } from "@/lib/muntra-client";
import { takenSlots } from "@/lib/store";

export type { OpenSlot };

function weekday(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

function shiftDate(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function stockholmToday() {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    minutes: Number(part("hour")) * 60 + Number(part("minute")) + 60,
  };
}

function minutesOf(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

async function withoutLocalHolds(date: string, slots: OpenSlot[]) {
  const taken = await takenSlots(date);
  return slots.filter((slot) => {
    const begin = minutesOf(slot.time);
    return !taken.some((row) => {
      const booked = minutesOf(row.time);
      return begin < booked + row.minutes && booked < begin + slot.minutes;
    });
  });
}

function localSlots(date: string, minutes: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [] as OpenSlot[];
  const weekend = weekday(date) === 0 || weekday(date) === 6;
  const start = weekend ? 11 : 10;
  const now = stockholmToday();
  const slots: OpenSlot[] = [];
  for (let hour = start; hour < 17; hour += 1) {
    for (const minute of [0, 30]) {
      const begin = hour * 60 + minute;
      if (begin + minutes > 17 * 60) continue;
      if (date === now.date && begin < now.minutes) continue;
      const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
      const endTotal = begin + minutes;
      const end = `${String(Math.floor(endTotal / 60)).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
      slots.push({
        time,
        date,
        dtstart: `${date}T${time}:00`,
        dtend: `${date}T${end}:00`,
        minutes,
      });
    }
  }
  return slots;
}

export async function soonestSlot(serviceId: string, newPatient: boolean) {
  const service = serviceById(serviceId);
  const today = stockholmToday().date;
  if (muntraLive()) {
    if (!service?.muntraProcedureId) return { ok: false as const, error: "Den här behandlingen bokas genom att ringa kliniken." };
    const result = await muntraSlots(service.muntraProcedureId, newPatient, today);
    if (!result.ok) return { ok: false as const, error: result.error };
    const next = result.window.next;
    if (!next) return { ok: true as const, date: "", time: "", dtstart: "", dtend: "", minutes: service.minutes };
    return { ok: true as const, date: next.date, time: next.time, dtstart: next.dtstart, dtend: next.dtend, minutes: next.minutes };
  }
  for (let offset = 0; offset < 6; offset += 1) {
    const date = shiftDate(today, offset);
    const slots = await withoutLocalHolds(date, localSlots(date, service?.minutes ?? 30));
    if (slots[0]) return { ok: true as const, date, time: slots[0].time, dtstart: slots[0].dtstart, dtend: slots[0].dtend, minutes: slots[0].minutes };
  }
  return { ok: true as const, date: "", time: "", dtstart: "", dtend: "", minutes: service?.minutes ?? 30 };
}

export async function freeSlots(date: string, serviceId: string, newPatient: boolean) {
  const service = serviceById(serviceId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { slots: [] as OpenSlot[] };
  if (!muntraLive()) {
    const slots = await withoutLocalHolds(date, localSlots(date, service?.minutes ?? 30));
    return { slots };
  }
  if (!service?.muntraProcedureId) return { slots: [] as OpenSlot[], error: "Den här behandlingen bokas genom att ringa kliniken." };
  const result = await muntraSlots(service.muntraProcedureId, newPatient, date);
  if (!result.ok) return { slots: [] as OpenSlot[], error: result.error };
  const slots = await withoutLocalHolds(date, result.window.slots.filter((slot) => slot.date === date));
  return { slots };
}
