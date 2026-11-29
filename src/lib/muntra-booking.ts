function setting(name: string, fallback: string) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

const muntraLocation = "Seminariegatan 10, 41313 Göteborg";

export type MuntraBookingDraft = {
  api_base: string;
  slots: {
    path: "/api/muntra-caregiver-at-locations";
    query: {
      caregiver_id: string;
      caregiver_at_location_id: string;
      procedure_ids?: string;
      new_patient: boolean;
      next_free_slot_period_in_months: 2;
      include: "free_bookable_slots,next_free_bookable_slot";
    };
  };
  booking: {
    path: "/api/muntra-bookings";
    query: { patient_personal_id: string };
    body: {
      data: {
        type: "muntra-bookings";
        attributes: {
          booked_by_patient: true;
          class: "PUBLIC";
          new_patient: boolean;
          dtstart: string;
          dtend: string;
          status: "CONFIRMED";
          transp: "OPAQUE";
          text: "";
          uid: null;
          summary: string;
          description: string;
          location: typeof muntraLocation;
          referral_source: "divatandklinik.se";
          first_name: string;
          last_name: string;
          e_mail_address: string;
          phone_number_cell: string;
        };
        relationships: {
          clinic: { data: { id: string; type: "muntra-clinics" } };
          organizer: { data: { id: string; type: "muntra-caregivers" } };
          procedure?: { data: { id: string; type: "muntra-procedure" } };
        };
      };
      include: "booking_attendees.patient";
    };
  };
};

export function ageOnDate(personalId: string, date: string) {
  const digits = personalId.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  let day = Number(digits.slice(6, 8));
  if (day > 60) day -= 60;
  const [onYear, onMonth, onDay] = date.split("-").map(Number);
  let age = onYear - year;
  if (onMonth < month || (onMonth === month && onDay < day)) age -= 1;
  return age;
}

export function swedishMobile(value: string) {
  const compact = value.replace(/[\s()-]/g, "");
  const digits = compact.startsWith("+") ? `+${compact.slice(1).replace(/\D/g, "")}` : compact.replace(/\D/g, "");
  let national = "";
  if (digits.startsWith("+46")) national = digits.slice(3).replace(/^0/, "");
  else if (digits.startsWith("0046")) national = digits.slice(4).replace(/^0/, "");
  else if (digits.startsWith("0")) national = digits.slice(1);
  else national = digits;
  if (!/^7\d{8}$/.test(national)) return null;
  return `+46${national}`;
}

export function stockholmDateTime(date: string, time: string, extraMinutes = 0) {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const total = hour * 60 + minute + extraMinutes;
  const shifted = new Date(Date.UTC(year, month - 1, day + Math.floor(total / 1440)));
  const minutes = ((total % 1440) + 1440) % 1440;
  const wall = `${shifted.toISOString().slice(0, 10)}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
  const zone = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Stockholm",
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date(`${wall}Z`))
    .find((part) => part.type === "timeZoneName")?.value ?? "GMT+1";
  const match = zone.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  const sign = match?.[1] ?? "+";
  const hours = String(match?.[2] ?? "1").padStart(2, "0");
  const mins = String(match?.[3] ?? "0").padStart(2, "0");
  return `${wall}${sign}${hours}:${mins}`;
}

function luhnOk(ten: string) {
  let sum = 0;
  for (let index = 0; index < 10; index += 1) {
    let digit = Number(ten[index]);
    if (index % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function swedishPersonalId(value: string) {
  const marked = value.trim().replace(/\s/g, "");
  const digits = marked.replace(/\D/g, "");
  if (digits.length !== 10 && digits.length !== 12) return null;
  const separator = marked.includes("+") ? "+" : "-";
  const yearDigits = digits.length === 12 ? digits.slice(0, 4) : digits.slice(0, 2);
  const month = Number(digits.slice(digits.length === 12 ? 4 : 2, digits.length === 12 ? 6 : 4));
  const rawDay = Number(digits.slice(digits.length === 12 ? 6 : 4, digits.length === 12 ? 8 : 6));
  const last = digits.slice(-4);
  let year: number;
  if (yearDigits.length === 4) year = Number(yearDigits);
  else {
    const shortYear = Number(yearDigits);
    const currentYear = new Date().getFullYear() % 100;
    const century = shortYear > currentYear ? 1900 : 2000;
    year = (separator === "+" ? century - 100 : century) + shortYear;
  }
  const calendarDay = rawDay > 60 ? rawDay - 60 : rawDay;
  if (month < 1 || month > 12 || calendarDay < 1 || calendarDay > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, calendarDay));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== calendarDay) return null;
  const ten = `${String(year).slice(2)}${String(month).padStart(2, "0")}${String(rawDay).padStart(2, "0")}${last}`;
  if (!luhnOk(ten)) return null;
  return `${year}${String(month).padStart(2, "0")}${String(rawDay).padStart(2, "0")}-${last}`;
}

export function textContainsPersonalId(value: string) {
  const candidates = value.match(/\d{6}[-+ ]?\d{4}|\d{8}[-+ ]?\d{4}/g) ?? [];
  return candidates.some((item) => swedishPersonalId(item));
}

export function priceAmount(label: string) {
  const match = label.match(/(\d[\d\s]*)\s*kr/);
  if (!match) return undefined;
  const amount = Number(match[1].replace(/\s/g, ""));
  return Number.isFinite(amount) ? amount : undefined;
}

export function muntraBookingDraft(input: {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  message: string;
  date: string;
  time: string;
  minutes: number;
  summary: string;
  location: string;
  newPatient: boolean;
  personalId: string;
  journalName?: string;
  muntraProcedureId?: string;
  dtstart?: string;
  dtend?: string;
}) {
  const phone = swedishMobile(input.phone);
  const email = input.email.trim();
  if (!phone) return { ok: false as const, error: "Ange ett svenskt mobilnummer, till exempel 070 123 45 67." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false as const, error: "Ange en e-postadress. Den behövs för bokningen." };
  }
  const personalId = swedishPersonalId(input.personalId);
  if (!personalId) return { ok: false as const, error: "Ange personnummer med tolv siffror, till exempel ÅÅÅÅMMDD-XXXX." };
  const text = `${input.firstName}\n${input.lastName}\n${phone}\n${email}\n${input.message}`;
  if (textContainsPersonalId(text)) {
    return { ok: false as const, error: "Skriv personnumret bara i fältet för personnummer, inte i namn, telefon, e-post eller meddelande." };
  }
  const description = input.message.trim();
  const dtstart = input.dtstart || stockholmDateTime(input.date, input.time);
  const dtend = input.dtend || stockholmDateTime(input.date, input.time, input.minutes);
  const clinicId = setting("MUNTRA_CLINIC_ID", "2381");
  const caregiverId = setting("MUNTRA_CAREGIVER_ID", "2562");
  const draft: MuntraBookingDraft = {
    api_base: setting("MUNTRA_API_BASE", "https://api.muntra.com"),
    slots: {
      path: "/api/muntra-caregiver-at-locations",
      query: {
        caregiver_id: caregiverId,
        caregiver_at_location_id: setting("MUNTRA_CAREGIVER_LOCATION_ID", "9436"),
        ...(input.muntraProcedureId ? { procedure_ids: input.muntraProcedureId } : {}),
        new_patient: input.newPatient,
        next_free_slot_period_in_months: 2,
        include: "free_bookable_slots,next_free_bookable_slot",
      },
    },
    booking: {
      path: "/api/muntra-bookings",
      query: { patient_personal_id: personalId.replace("-", "") },
      body: {
        data: {
          type: "muntra-bookings",
          attributes: {
            booked_by_patient: true,
            class: "PUBLIC",
            new_patient: input.newPatient,
            dtstart,
            dtend,
            status: "CONFIRMED",
            transp: "OPAQUE",
            text: "",
            uid: null,
            summary: `Bokning: ${input.journalName || input.summary}`,
            description,
            location: muntraLocation,
            referral_source: "divatandklinik.se",
            first_name: input.firstName.trim(),
            last_name: input.lastName.trim(),
            e_mail_address: email,
            phone_number_cell: phone,
          },
          relationships: {
            clinic: { data: { id: clinicId, type: "muntra-clinics" } },
            organizer: { data: { id: caregiverId, type: "muntra-caregivers" } },
            ...(input.muntraProcedureId
              ? { procedure: { data: { id: input.muntraProcedureId, type: "muntra-procedure" as const } } }
              : {}),
          },
        },
        include: "booking_attendees.patient",
      },
    },
  };
  return { ok: true as const, phone, personalId, draft };
}
