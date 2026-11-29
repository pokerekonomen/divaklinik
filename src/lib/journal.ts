import { serviceById } from "@/lib/booking-data";
import {
  claimPatient,
  forgetSlotCache,
  muntraBusyError,
  releasePatient,
} from "@/lib/muntra-limit";
import { muntraBook, muntraLive } from "@/lib/muntra-client";
import { ageOnDate, muntraBookingDraft, textContainsPersonalId } from "@/lib/muntra-booking";
import { confirmBooking, duplicatePatientError, holdSlot, listBookings, releaseHold, takenSlots, upcomingForPersonalId, updateBooking } from "@/lib/store";

export type JournalMode = "test";

export type JournalHold = {
  serviceId: string;
  serviceName: string;
  practitionerId: "shahram";
  date: string;
  time: string;
  minutes: number;
  dtstart?: string;
  dtend?: string;
  newPatient?: boolean;
};

export type JournalPatient = {
  name: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  message: string;
  newPatient: boolean;
  summary: string;
  location: string;
  personalId: string;
  price?: number;
};

const muntraCeiling = 80;
const callBudget = 70;

const busyError = muntraBusyError();

export function bookingPayloadError(patient: JournalPatient) {
  const text = `${patient.name}\n${patient.phone}\n${patient.email}\n${patient.message}`;
  if (textContainsPersonalId(text)) {
    return "Skriv personnumret bara i fältet för personnummer, inte i namn, telefon, e-post eller meddelande.";
  }
  return null;
}

export const journal = {
  mode: "test" as const,
  ceiling: muntraCeiling,
  budget: callBudget,
  async taken(date: string) {
    return { ok: true as const, rows: await takenSlots(date) };
  },
  async hold(input: JournalHold) {
    return holdSlot(input);
  },
  async confirm(id: string, patient: JournalPatient) {
    const blocked = bookingPayloadError(patient);
    if (blocked) return { ok: false as const, error: blocked };
    const rows = await listBookings();
    const held = rows.find((row) => row.id === id);
    if (!held) return { ok: false as const, error: "Reservationen har gått ut. Välj tiden igen." };
    const service = serviceById(held.serviceId);
    const draft = muntraBookingDraft({
      firstName: patient.firstName,
      lastName: patient.lastName,
      phone: patient.phone,
      email: patient.email,
      message: patient.message,
      date: held.date,
      time: held.time,
      minutes: held.minutes,
      summary: patient.summary,
      location: patient.location,
      personalId: patient.personalId,
      journalName: service?.journalName,
      muntraProcedureId: service?.muntraProcedureId,
      dtstart: held.dtstart,
      dtend: held.dtend,
      newPatient: held.newPatient ?? patient.newPatient,
    });
    if (!draft.ok) return draft;
    if (held.status === "held" && held.expiresAt && new Date(held.expiresAt).getTime() < Date.now()) {
      return { ok: false as const, error: "Reservationen har gått ut. Välj tiden igen." };
    }
    if (muntraLive()) {
      if (!service?.muntraProcedureId || !held.dtstart || !held.dtend) {
        return { ok: false as const, error: "Den här behandlingen bokas genom att ringa kliniken." };
      }
      const minAge = Math.max(20, service.muntraMinAge ?? 20);
      const age = ageOnDate(draft.personalId, held.date);
      if (age !== null && age < minAge) {
        return { ok: false as const, error: `Den här behandlingen gäller från ${minAge} år.` };
      }
    }
    if (await upcomingForPersonalId(draft.personalId)) return { ok: false as const, error: duplicatePatientError };
    const until = new Date(draft.draft.booking.body.data.attributes.dtend).getTime();
    const claimed = await claimPatient(draft.personalId, Number.isFinite(until) ? until : Date.now() + 24 * 60 * 60 * 1000);
    if (claimed === "down") return { ok: false as const, error: busyError };
    if (!claimed) return { ok: false as const, error: duplicatePatientError };
    let muntraRef = "";
    if (muntraLive()) {
      const posted = await muntraBook(draft.draft);
      if (!posted.ok) {
        if (!posted.uncertain) await releasePatient(draft.personalId);
        return { ok: false as const, error: posted.error };
      }
      muntraRef = posted.id;
    }
    await forgetSlotCache();
    const saved = await confirmBooking(id, {
      ...patient,
      phone: draft.phone,
      personalId: draft.personalId,
      dtstart: draft.draft.booking.body.data.attributes.dtstart,
      dtend: draft.draft.booking.body.data.attributes.dtend,
      summary: draft.draft.booking.body.data.attributes.summary,
      muntraRef,
    });
    if (!saved.ok) await releasePatient(draft.personalId);
    return saved;
  },
  async release(id: string) {
    await forgetSlotCache();
    await releaseHold(id);
  },
  async cancel(id: string) {
    const rows = await listBookings();
    const row = rows.find((item) => item.id === id);
    await forgetSlotCache();
    await updateBooking(id, "cancelled");
    if (row?.personalId) await releasePatient(row.personalId);
  },
};
