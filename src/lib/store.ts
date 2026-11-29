import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";

export type BookingRecord = {
  id: string;
  serviceId: string;
  serviceName: string;
  practitionerId: string;
  date: string;
  time: string;
  minutes: number;
  name: string;
  firstName?: string;
  lastName?: string;
  phone: string;
  email: string;
  personalId?: string;
  message: string;
  newPatient?: boolean;
  dtstart?: string;
  dtend?: string;
  summary?: string;
  price?: number;
  status: "held" | "confirmed" | "cancelled";
  channel: "test";
  journalRef?: string;
  createdAt: string;
  expiresAt?: string;
};

export type MessageRecord = {
  id: string;
  name: string;
  phone: string;
  email: string;
  message: string;
  createdAt: string;
};

const dir = path.join(process.cwd(), "data");
const bookingFile = path.join(dir, "bookings.json");
const messageFile = path.join(dir, "messages.json");

async function readList<T>(file: string): Promise<T[]> {
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeList<T>(file: string, rows: T[]) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(rows, null, 2));
}

function active(row: BookingRecord, now = Date.now()) {
  if (row.status === "cancelled") return false;
  if (row.status === "held" && row.expiresAt && new Date(row.expiresAt).getTime() < now) return false;
  return true;
}

function minutesOf(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function overlaps(start: number, length: number, otherStart: number, otherLength: number) {
  return start < otherStart + otherLength && otherStart < start + length;
}

export async function takenSlots(date: string) {
  const rows = await readList<BookingRecord>(bookingFile);
  return rows
    .filter((row) => row.date === date && active(row))
    .map((row) => ({ time: row.time, minutes: row.minutes, practitionerId: row.practitionerId }));
}

export async function holdSlot(input: Omit<BookingRecord, "id" | "status" | "channel" | "journalRef" | "createdAt" | "expiresAt" | "name" | "phone" | "email" | "message">) {
  const rows = await readList<BookingRecord>(bookingFile);
  const start = minutesOf(input.time);
  const clash = rows.some(
    (row) => row.date === input.date && active(row) && overlaps(start, input.minutes, minutesOf(row.time), row.minutes),
  );
  if (clash) return { ok: false as const, error: "Tiden hann bli bokad. Välj en annan tid." };
  const record: BookingRecord = {
    ...input,
    id: randomUUID(),
    name: "",
    phone: "",
    email: "",
    message: "",
    status: "held",
    channel: "test",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  };
  rows.push(record);
  await writeList(bookingFile, rows);
  return { ok: true as const, id: record.id };
}

function idDigits(value: string) {
  return value.replace(/\D/g, "");
}

function stockholmNow() {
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
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

function stillAhead(row: BookingRecord, now = stockholmNow()) {
  const end = minutesOf(row.time) + row.minutes;
  const endTime = `${String(Math.floor(end / 60) % 24).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
  if (row.date > now.date) return true;
  if (row.date < now.date) return false;
  return endTime > now.time;
}

export const duplicatePatientError = "Det finns redan en kommande tid på det här personnumret. Ring kliniken om du vill ändra den.";

export async function upcomingForPersonalId(personalId: string) {
  const digits = idDigits(personalId);
  if (!digits) return null;
  const rows = await readList<BookingRecord>(bookingFile);
  return rows.find((row) => row.status === "confirmed" && row.personalId && idDigits(row.personalId) === digits && stillAhead(row)) ?? null;
}

export async function confirmBooking(
  id: string,
  details: Pick<BookingRecord, "name" | "phone" | "email" | "message"> &
    Partial<Pick<BookingRecord, "firstName" | "lastName" | "newPatient" | "personalId" | "dtstart" | "dtend" | "summary" | "price">> & { muntraRef?: string },
) {
  const rows = await readList<BookingRecord>(bookingFile);
  const row = rows.find((item) => item.id === id);
  if (!row || !active(row) || row.status === "cancelled") {
    return { ok: false as const, error: "Reservationen har gått ut. Välj tiden igen." };
  }
  const start = minutesOf(row.time);
  const clash = rows.some(
    (item) =>
      item.id !== id &&
      item.date === row.date &&
      item.status === "confirmed" &&
      overlaps(start, row.minutes, minutesOf(item.time), item.minutes),
  );
  if (clash) return { ok: false as const, error: "Tiden är redan bokad." };
  if (details.personalId) {
    const digits = idDigits(details.personalId);
    const duplicate = rows.some(
      (item) => item.id !== id && item.status === "confirmed" && item.personalId && idDigits(item.personalId) === digits && stillAhead(item),
    );
    if (duplicate) return { ok: false as const, error: duplicatePatientError };
  }
  row.name = details.name;
  row.firstName = details.firstName;
  row.lastName = details.lastName;
  row.phone = details.phone;
  row.email = details.email;
  row.personalId = details.personalId;
  row.message = details.message;
  row.newPatient = details.newPatient;
  row.dtstart = details.dtstart;
  row.dtend = details.dtend;
  row.summary = details.summary;
  row.price = details.price;
  row.status = "confirmed";
  row.channel = "test";
  row.journalRef = details.muntraRef || `test:${row.id}`;
  row.expiresAt = undefined;
  await writeList(bookingFile, rows);
  return { ok: true as const, booking: row };
}

export async function releaseHold(id: string) {
  const rows = await readList<BookingRecord>(bookingFile);
  const next = rows.filter((row) => !(row.id === id && row.status === "held"));
  if (next.length !== rows.length) await writeList(bookingFile, next);
}

export async function listBookings() {
  const rows = await readList<BookingRecord>(bookingFile);
  return rows.sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
}

export async function updateBooking(id: string, status: BookingRecord["status"]) {
  const rows = await readList<BookingRecord>(bookingFile);
  const row = rows.find((item) => item.id === id);
  if (!row) return;
  row.status = status;
  await writeList(bookingFile, rows);
}

export async function saveMessage(input: Omit<MessageRecord, "id" | "createdAt">) {
  const rows = await readList<MessageRecord>(messageFile);
  rows.push({ ...input, id: randomUUID(), createdAt: new Date().toISOString() });
  await writeList(messageFile, rows);
}

export async function listMessages() {
  return readList<MessageRecord>(messageFile);
}
