"use client";

import { LazyMotion, domAnimation, m, AnimatePresence } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { cancelHold, completeBooking, reserveTime } from "@/app/boka/actions";
import { freeSlots, soonestSlot, type OpenSlot } from "@/app/boka/slots";
import { services, type Service } from "@/lib/booking-data";
import { clinic } from "@/lib/clinic";
import { cn } from "@/lib/cn";
import { SplitHeading } from "@/components/split-heading";

type Confirmed = {
  id: string;
  serviceName: string;
  date: string;
  time: string;
  minutes: number;
  name: string;
  inJournal: boolean;
};

function monthMatrix(anchor: Date) {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const first = new Date(year, month, 1);
  const start = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: Array<Date | null> = Array.from({ length: start }, () => null);
  for (let day = 1; day <= days; day += 1) cells.push(new Date(year, month, day));
  return cells;
}

function iso(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function fromIso(value: string) {
  return new Date(`${value}T12:00:00`);
}

function addDays(value: string, amount: number) {
  const date = fromIso(value);
  date.setDate(date.getDate() + amount);
  return iso(date);
}

function nextOpenDay() {
  const date = new Date();
  if (date.getHours() >= 16) date.setDate(date.getDate() + 1);
  return iso(date);
}

function pretty(date: string) {
  return fromIso(date).toLocaleDateString("sv-SE", { weekday: "long", day: "numeric", month: "long" });
}

function endsAt(time: string, minutes: number) {
  const [hour, minute] = time.split(":").map(Number);
  const total = hour * 60 + minute + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function ics(booking: Confirmed) {
  const [h, m] = booking.time.split(":").map(Number);
  const endTotal = h * 60 + m + booking.minutes;
  const stamp = booking.date.replaceAll("-", "");
  const start = `${stamp}T${booking.time.replace(":", "")}00`;
  const end = `${stamp}T${String(Math.floor(endTotal / 60)).padStart(2, "0")}${String(endTotal % 60).padStart(2, "0")}00`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Diva Tandklinik//SV",
    "BEGIN:VEVENT",
    `DTSTART;TZID=Europe/Stockholm:${start}`,
    `DTEND;TZID=Europe/Stockholm:${end}`,
    `SUMMARY:Diva Tandklinik – ${booking.serviceName}`,
    "LOCATION:Seminariegatan 10\\, 413 13 Göteborg",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}

export function BookingWizard({
  initialService,
  catalog = services,
  place = clinic,
  live = false,
}: {
  initialService?: string;
  catalog?: Service[];
  place?: {
    dentist: string;
    street: string;
    city: string;
    name: string;
    minAge: number;
    phoneDisplay: string;
    phoneTel?: string;
    directions?: string;
  };
  live?: boolean;
}) {
  const known = catalog.some((item) => item.id === initialService);
  const [step, setStep] = useState(known ? 1 : 0);
  const [serviceId, setServiceId] = useState(known ? initialService! : "");
  const [cursor, setCursor] = useState(() => new Date());
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<OpenSlot[]>([]);
  const [newPatient, setNewPatient] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [time, setTime] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [holdId, setHoldId] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<Confirmed | null>(null);
  const [infoId, setInfoId] = useState("");
  const [showMonth, setShowMonth] = useState(false);
  const [finding, setFinding] = useState(false);
  const service = catalog.find((item) => item.id === serviceId);
  const cells = useMemo(() => monthMatrix(cursor), [cursor]);
  const today = iso(new Date());
  const strip = date || nextOpenDay();

  async function loadDay(value: string, id = serviceId, patient = newPatient) {
    setDate(value);
    setTime("");
    setError("");
    setLoadingSlots(true);
    try {
      const result = await freeSlots(value, id, patient);
      setSlots(result.slots);
      if (result.error) setError(result.error);
    } catch {
      setSlots([]);
      setError("Tiderna kunde inte hämtas. Försök igen eller ring kliniken.");
    } finally {
      setLoadingSlots(false);
    }
  }

  useEffect(() => {
    if (step === 1 && service && !date) void loadDay(nextOpenDay(), service.id, newPatient);
    // Datumet hämtas en gång när tidsteget öppnas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, serviceId]);

  async function leaveHold() {
    if (!holdId) return;
    const id = holdId;
    setHoldId("");
    try {
      await cancelHold(id);
    } catch {
      setHoldId(id);
    }
  }

  async function goTo(index: number) {
    if (step === 2 && index < 2) await leaveHold();
    setError("");
    setStep(index);
  }

  function choose(item: Service) {
    setServiceId(item.id);
    setInfoId("");
    setStep(1);
    void loadDay(date || nextOpenDay(), item.id, newPatient);
  }

  async function findSoonest() {
    if (!service || finding) return;
    setFinding(true);
    setError("");
    try {
      const result = await soonestSlot(service.id, newPatient);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (!result.date) {
        setError(`Ingen ledig tid de närmaste dagarna. Ring ${place.phoneDisplay}.`);
        return;
      }
      await loadDay(result.date, service.id, newPatient);
    } catch {
      setError("Nästa tid kunde inte hämtas. Försök igen eller ring kliniken.");
    } finally {
      setFinding(false);
    }
  }

  function holdExpired() {
    setHoldId("");
    setStep(1);
    setError("Reservationen gick ut. Välj tiden igen.");
    if (service) void loadDay(date, service.id, newPatient);
  }

  async function goToDetails(slot: OpenSlot) {
    if (!serviceId || !date || !slot) {
      setError("Välj behandling, datum och tid.");
      return;
    }
    setTime(slot.time);
    setMinutes(slot.minutes);
    setPending(true);
    setError("");
    try {
      if (holdId) await cancelHold(holdId);
      const result = await reserveTime({
        serviceId,
        date,
        time: slot.time,
        dtstart: slot.dtstart,
        dtend: slot.dtend,
        minutes: slot.minutes,
        newPatient,
      });
      if (!result.ok) {
        if (service) await loadDay(date, service.id, newPatient);
        setError(result.error);
        return;
      }
      setHoldId(result.id);
      setStep(2);
    } catch {
      setError("Tiden kunde inte reserveras. Försök igen eller ring kliniken.");
    } finally {
      setPending(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    formData.set("id", holdId);
    if (service) {
      formData.set("serviceName", service.name);
      formData.set("priceLabel", service.priceLabel);
    }
    setPending(true);
    setError("");
    try {
      const result = await completeBooking(formData);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setDone({
        id: result.booking.id,
        serviceName: result.booking.serviceName,
        date: result.booking.date,
        time: result.booking.time,
        minutes: result.booking.minutes,
        name: result.booking.name,
        inJournal: Boolean(result.booking.journalRef && !result.booking.journalRef.startsWith("test:")),
      });
    } catch {
      setError("Bokningen kunde inte sparas. Försök igen eller ring kliniken.");
    } finally {
      setPending(false);
    }
  }

  const calendarFile = useMemo(
    () => (done ? URL.createObjectURL(new Blob([ics(done)], { type: "text/calendar" })) : ""),
    [done],
  );
  useEffect(() => {
    return () => {
      if (calendarFile) URL.revokeObjectURL(calendarFile);
    };
  }, [calendarFile]);

  if (done && service) {
    return (
      <section className="rounded-[28px] bg-paper p-6 shadow-[0_16px_40px_rgba(29,36,71,0.06)] md:p-8">
        <p className="kicker">Bokningskvitto</p>
        <SplitHeading className="mt-2 font-serif text-4xl">{done.inJournal ? "Tiden är bokad" : "Tiden är reserverad"}</SplitHeading>
        <p className="mt-3 text-muted">
          {done.inJournal
            ? `${done.name}, tiden ${pretty(done.date)} kl ${done.time} för ${done.serviceName.toLowerCase()} är bokad hos ${place.dentist}.`
            : `${done.name}, tiden ${pretty(done.date)} kl ${done.time} för ${done.serviceName.toLowerCase()} är sparad i testbokningen. Den är inte skriven till journalsystemet. Behandlingen utförs av ${place.dentist}.`}
        </p>
        <dl className="mt-6 grid gap-2 text-sm">
          <div className="flex justify-between gap-4 border-b border-line py-2"><dt>Plats</dt><dd>{place.street}, {place.city}</dd></div>
          <div className="flex justify-between gap-4 border-b border-line py-2"><dt>Tandläkare</dt><dd>{place.dentist}</dd></div>
          <div className="flex justify-between gap-4 border-b border-line py-2"><dt>Tid</dt><dd>{done.time}–{endsAt(done.time, done.minutes)}</dd></div>
          <div className="flex justify-between gap-4 border-b border-line py-2"><dt>Pris</dt><dd>{service.priceLabel}</dd></div>
          <div className="flex justify-between gap-4 py-2"><dt>Referens</dt><dd>{done.id.slice(0, 8)}</dd></div>
        </dl>
        <p className="mt-4 text-sm text-muted">Betalning sker på kliniken. Kom några minuter före. Vill du ändra eller avboka ringer du {place.phoneDisplay}.</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <a href={calendarFile} download="diva-tandklinik.ics" className="inline-flex h-12 items-center rounded-full bg-rose px-5 text-white">
            Lägg till i kalendern
          </a>
          {place.directions ? (
            <a href={place.directions} className="inline-flex h-12 items-center rounded-full border border-line px-5">Vägbeskrivning</a>
          ) : null}
          {place.phoneTel ? (
            <a href={`tel:${place.phoneTel}`} className="inline-flex h-12 items-center rounded-full border border-line px-5">Ring kliniken</a>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <LazyMotion features={domAnimation}>
      <div>
        <ol className="mb-6 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {["Behandling", "Tid", "Uppgifter"].map((label, index) => (
            <li key={label}>
              <button
                type="button"
                disabled={index > step}
                onClick={() => goTo(index)}
                className={cn("disabled:cursor-default", index === step ? "font-medium text-ink" : "text-muted")}
              >
                <span className="mr-2 inline-flex size-6 items-center justify-center rounded-full bg-sand text-xs text-rose">{index + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
        <AnimatePresence mode="wait">
          <m.div key={step} initial={false} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
            {step === 0 ? <ServiceList infoId={infoId} setInfoId={setInfoId} onChoose={choose} catalog={catalog} /> : null}
            {step === 1 && service ? (
              <TimeStep
                service={service}
                date={date}
                strip={strip}
                today={today}
                slots={slots}
                time={time}
                loading={loadingSlots}
                pending={pending}
                error={error}
                showMonth={showMonth}
                cursor={cursor}
                cells={cells}
                onBack={() => goTo(0)}
                onPick={(value) => loadDay(value, service.id, newPatient)}
                newPatient={newPatient}
                onNewPatient={(value) => {
                  setNewPatient(value);
                  if (date) void loadDay(date, service.id, value);
                }}
                onSoonest={findSoonest}
                finding={finding}
                onContinue={goToDetails}
                onToggleMonth={() => setShowMonth((open) => !open)}
                onCursor={setCursor}
                place={place}
              />
            ) : null}
            {step === 2 && service ? (
              <form onSubmit={onSubmit} className="grid gap-4">
                <div className="rounded-[24px] bg-sand/70 p-5">
                  <p className="text-sm leading-relaxed">
                    Du bokar en <strong>{service.name.toLowerCase()}</strong>, {pretty(date)}, klockan <strong>{time}</strong>.
                    Behandlingen utförs av <strong>{place.dentist}</strong> och slutar <strong>{endsAt(time, minutes)}</strong>
                    {service.priceLabel.includes("kr") ? <>. Pris <strong>{service.priceLabel}</strong></> : null}.
                  </p>
                  {service.priceNote ? <p className="mt-2 text-sm text-muted">{service.priceNote}</p> : null}
                  <HoldClock active={step === 2 && Boolean(holdId)} onExpire={holdExpired} live={live} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm">Förnamn<input name="first" required autoComplete="given-name" className="h-12 rounded-2xl border border-line bg-paper px-3" /></label>
                  <label className="grid gap-1 text-sm">Efternamn<input name="last" required autoComplete="family-name" className="h-12 rounded-2xl border border-line bg-paper px-3" /></label>
                  <label className="grid gap-1 text-sm">Mobil<input name="phone" required type="tel" autoComplete="tel" inputMode="tel" placeholder="070 123 45 67" className="h-12 rounded-2xl border border-line bg-paper px-3" /></label>
                  <label className="grid gap-1 text-sm">E-post<input name="email" required type="email" autoComplete="email" className="h-12 rounded-2xl border border-line bg-paper px-3" /></label>
                  <label className="grid gap-1 text-sm sm:col-span-2">
                    Personnummer
                    <input name="personalId" required autoComplete="off" inputMode="numeric" spellCheck={false} placeholder="ÅÅÅÅMMDD-XXXX" className="h-12 rounded-2xl border border-line bg-paper px-3" />
                  </label>
                </div>
                <p className="-mt-2 text-sm text-muted">Mobilnummer och e-post behövs för bokningen. Personnumret används för att koppla tiden till rätt patient hos {place.dentist}. Skriv det inte i meddelandet.</p>
                {newPatient ? <input type="hidden" name="newPatient" value="on" /> : null}
                <p className="text-sm">{newPatient ? "Bokningen gäller en ny patient." : "Bokningen gäller en patient som varit här tidigare."}</p>
                <label className="flex gap-3 text-sm">
                  <input type="checkbox" name="calm" className="mt-1" />
                  <span>Jag är tandvårdsrädd och önskar extra försiktighet.</span>
                </label>
                <label className="grid gap-1 text-sm">
                  Meddelande till kliniken, valfritt
                  <textarea name="message" maxLength={400} placeholder="Till exempel hur du vill bli bemött. Lämna inga medicinska uppgifter här." className="min-h-24 rounded-2xl border border-line bg-paper px-3 py-2" />
                </label>
                <label className="flex gap-3 text-sm"><input type="checkbox" name="age" required className="mt-1" /><span>Jag är minst {place.minAge} år.</span></label>
                <label className="flex gap-3 text-sm">
                  <input type="checkbox" name="consent" required className="mt-1" />
                  <span>
                    Jag godkänner att uppgifterna, inklusive personnummer, används för att hantera besöket och har läst{" "}
                    <Link href="/privacy-policy" className="underline">integritetspolicyn</Link>.
                  </span>
                </label>
                {error ? <p className="text-sm text-alert" role="alert">{error}</p> : null}
                <div className="flex gap-2">
                  <button type="button" className="h-12 flex-1 rounded-full border border-line" onClick={() => goTo(1)}>Tillbaka</button>
                  <button disabled={pending} className="h-12 flex-1 rounded-full bg-rose text-white disabled:opacity-40">{pending ? "Bokar…" : "Bekräfta bokning"}</button>
                </div>
              </form>
            ) : null}
          </m.div>
        </AnimatePresence>
      </div>
    </LazyMotion>
  );
}

function HoldClock({ active, onExpire, live }: { active: boolean; onExpire: () => void; live: boolean }) {
  const expire = useRef(onExpire);
  expire.current = onExpire;
  const [left, setLeft] = useState(10 * 60);
  useEffect(() => {
    if (!active) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, 10 * 60 - Math.floor((Date.now() - started) / 1000));
      setLeft(remaining);
      if (remaining === 0) {
        window.clearInterval(timer);
        expire.current();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const minutes = Math.floor(left / 60);
  const seconds = String(left % 60).padStart(2, "0");
  return (
    <p className={cn("mt-2 text-sm", left < 60 ? "text-alert" : "text-muted")}>
      Tiden hålls i {minutes}:{seconds}. Betalning sker på kliniken. {live ? "Tiden skickas till journalsystemet när du bekräftar." : "Testbokningen skickas inte till journalsystemet."}
    </p>
  );
}

function ServiceList({
  infoId,
  setInfoId,
  onChoose,
  catalog,
}: {
  infoId: string;
  setInfoId: (id: string) => void;
  onChoose: (service: Service) => void;
  catalog: Service[];
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const match = (item: Service) => !needle || `${item.name} ${item.summary} ${item.category}`.toLowerCase().includes(needle);
  const common = catalog.filter((item) => item.group === "vanlig" && match(item));
  const more = catalog.filter((item) => item.group === "mer" && match(item));
  return (
    <div className="grid gap-8">
      <label className="grid gap-1 text-sm">
        Sök behandling
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Till exempel undersökning eller akut" className="h-12 rounded-2xl border border-line bg-paper px-3" />
      </label>
      {common.length ? <ServiceGroup title="Hur kan vi hjälpa dig?" items={common} infoId={infoId} setInfoId={setInfoId} onChoose={onChoose} /> : null}
      {more.length ? <ServiceGroup title="Fler tider" items={more} infoId={infoId} setInfoId={setInfoId} onChoose={onChoose} /> : null}
      {!common.length && !more.length ? <p className="text-sm text-muted">Ingen behandling matchar sökningen.</p> : null}
    </div>
  );
}

function ServiceGroup({
  title,
  items,
  infoId,
  setInfoId,
  onChoose,
}: {
  title: string;
  items: Service[];
  infoId: string;
  setInfoId: (id: string) => void;
  onChoose: (service: Service) => void;
}) {
  return (
    <section>
      <SplitHeading className="font-serif text-3xl">{title}</SplitHeading>
      <ul className="mt-4 divide-y divide-line overflow-hidden rounded-[24px] border border-line bg-paper">
        {items.map((item) => {
          const open = infoId === item.id;
          return (
            <li key={item.id}>
              <div className="flex items-stretch">
                <button type="button" onClick={() => onChoose(item)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-4 text-left hover:bg-sand/50">
                  <span className="min-w-0">
                    <span className="block font-medium">{item.name}</span>
                    <span className="mt-0.5 block text-sm text-muted">{item.summary}</span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`Mer om ${item.name}`}
                  onClick={() => setInfoId(open ? "" : item.id)}
                  className="grid w-12 shrink-0 place-items-center text-rose"
                >
                  i
                </button>
                <button type="button" onClick={() => onChoose(item)} aria-label={`Välj ${item.name}`} className="grid w-12 shrink-0 place-items-center text-muted">
                  →
                </button>
              </div>
              {open ? (
                <div className="px-4 pb-4 text-sm text-muted">
                  <p>{item.details}</p>
                  <p className="mt-2 text-ink">{item.minutes} minuter · {item.priceLabel}</p>
                  {item.priceNote ? <p className="mt-1">{item.priceNote}</p> : null}
                  {item.page ? <Link href={item.page} className="mt-2 inline-flex min-h-11 items-center text-rose-deep">Läs mer om behandlingen</Link> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TimeStep({
  service,
  date,
  strip,
  today,
  slots,
  time,
  loading,
  pending,
  error,
  showMonth,
  cursor,
  cells,
  onBack,
  onPick,
  onSoonest,
  finding,
  newPatient,
  onNewPatient,
  onContinue,
  onToggleMonth,
  onCursor,
  place,
}: {
  service: Service;
  date: string;
  strip: string;
  today: string;
  slots: OpenSlot[];
  newPatient: boolean;
  onNewPatient: (value: boolean) => void;
  time: string;
  loading: boolean;
  pending: boolean;
  error: string;
  showMonth: boolean;
  cursor: Date;
  cells: Array<Date | null>;
  onBack: () => void;
  onPick: (value: string) => void;
  onSoonest: () => void;
  finding: boolean;
  onContinue: (slot: OpenSlot) => void;
  onToggleMonth: () => void;
  onCursor: (date: Date) => void;
  place: { name: string; dentist: string; phoneDisplay: string };
}) {
  const days = [0, 1, 2, 3, 4].map((offset) => addDays(strip, offset - 2));
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <SplitHeading className="font-serif text-3xl">Välj tid</SplitHeading>
          <p className="mt-1 text-sm">{service.name}</p>
          <p className="text-sm text-muted">{place.name} · {place.dentist}</p>
        </div>
        <button type="button" onClick={onBack} className="h-10 rounded-full border border-line px-4 text-sm">Ändra behandling</button>
      </div>
      <div className="mt-5 flex items-center gap-2">
        <button type="button" aria-label="Föregående dag" disabled={!date || date <= today} onClick={() => onPick(addDays(date, -1))} className="grid size-11 shrink-0 place-items-center rounded-full border border-line disabled:opacity-30">←</button>
        <div className="grid min-w-0 flex-1 grid-cols-3 gap-2 sm:grid-cols-5">
          {days.map((value, index) => {
            const day = fromIso(value);
            const past = value < today;
            return (
              <button
                key={value}
                type="button"
                disabled={past}
                onClick={() => onPick(value)}
                className={cn("min-h-16 rounded-2xl border px-1 py-2 text-center", value === date ? "border-ink bg-ink text-cream" : "border-line bg-paper", past && "opacity-35", (index === 0 || index === 4) && "hidden sm:block")}
              >
                <span className="block text-xs capitalize">{day.toLocaleDateString("sv-SE", { weekday: "short" })}</span>
                <span className="font-serif text-lg">{day.getDate()}</span>
              </button>
            );
          })}
        </div>
        <button type="button" aria-label="Senare dagar" onClick={() => onPick(addDays(date || strip, 1))} className="grid size-11 shrink-0 place-items-center rounded-full border border-line">→</button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={newPatient} onChange={(event) => onNewPatient(event.target.checked)} />
          Jag är ny patient
        </label>
        <button type="button" onClick={onSoonest} disabled={finding || loading} className="h-10 rounded-full bg-ink px-4 text-sm text-cream disabled:opacity-40">
          {finding ? "Söker…" : "Nästa lediga tid"}
        </button>
        <button type="button" onClick={onToggleMonth} className="text-sm text-rose-deep">{showMonth ? "Dölj kalender" : "Visa kalender"}</button>
      </div>
      {showMonth ? (
        <div className="mt-3 rounded-[24px] border border-line bg-paper p-3">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className="h-10 rounded-full px-3 hover:bg-sand" onClick={() => onCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} aria-label="Föregående månad">←</button>
            <p className="font-serif capitalize">{cursor.toLocaleDateString("sv-SE", { month: "long", year: "numeric" })}</p>
            <button type="button" className="h-10 rounded-full px-3 hover:bg-sand" onClick={() => onCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} aria-label="Nästa månad">→</button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted">
            {["Må", "Ti", "On", "To", "Fr", "Lö", "Sö"].map((day) => <div key={day}>{day}</div>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((cell, index) => {
              if (!cell) return <div key={`e-${index}`} />;
              const value = iso(cell);
              const past = value < today;
              return (
                <button key={value} type="button" disabled={past} onClick={() => onPick(value)} className={cn("h-10 rounded-full text-sm", value === date ? "bg-ink text-cream" : "hover:bg-sand", past && "text-muted/40")}>
                  {cell.getDate()}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="mt-5 grid gap-2">
        {loading ? <p className="text-sm">Hämtar tider…</p> : slots.length ? slots.map((slot) => (
          <div key={slot.dtstart} className={cn("flex items-center gap-3 rounded-2xl border px-3 py-3", time === slot.time ? "border-rose bg-blush" : "border-line bg-paper")}>
            <span className="grid h-10 min-w-24 shrink-0 place-items-center rounded-full bg-sand px-2 text-sm">{slot.time}–{endsAt(slot.time, slot.minutes)}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{place.dentist}</span>
              <span className="block text-sm text-muted">{slot.minutes} min · {service.priceLabel}</span>
            </span>
            <button type="button" disabled={pending} onClick={() => onContinue(slot)} className="h-10 shrink-0 rounded-full bg-rose px-4 text-sm text-white disabled:opacity-40">
              {pending && time === slot.time ? "…" : "Boka"}
            </button>
          </div>
        )) : (
          <p className="text-sm">
            {date === today
              ? `Inga tider kvar idag. Nya tider visas fram till kl 17. Välj en senare dag eller ring ${place.phoneDisplay}.`
              : `Inga lediga tider den dagen. Prova ett annat datum eller ring ${place.phoneDisplay}.`}
          </p>
        )}
      </div>
      {error ? <p className="mt-3 text-sm text-alert" role="alert">{error}</p> : null}
    </div>
  );
}
