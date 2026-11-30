import { clinic } from "@/lib/clinic";

type ContactMessage = { name: string; phone: string; email: string; message: string };

function stockholmNow() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

// Skickar kontaktformuläret till kliniken via Resend. Returnerar false om RESEND_API_KEY saknas.
export async function emailContactMessage(input: ContactMessage) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const from = process.env.CONTACT_FROM_EMAIL || "Diva Tandklinik <kontakt@divatandklinik.se>";
  const to = process.env.CONTACT_TO_EMAIL || clinic.email;
  const text = [
    "Nytt meddelande via kontaktformuläret på divatandklinik.se",
    "",
    `Tid: ${stockholmNow()}`,
    `Namn: ${input.name}`,
    `Telefon: ${input.phone}`,
    `E-post: ${input.email}`,
    "",
    input.message,
  ].join("\n");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      reply_to: input.email,
      subject: `Nytt meddelande från ${input.name}`,
      text,
    }),
  });
  if (!response.ok) throw new Error(`email ${response.status}`);
  return true;
}
