"use server";

import { textContainsPersonalId } from "@/lib/muntra-booking";
import { saveMessage } from "@/lib/store";
import { z } from "zod";

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(8).max(20),
  email: z.string().trim().email().max(120),
  message: z.string().trim().min(5).max(1000),
});

export async function sendMessage(formData: FormData) {
  const parsed = schema.safeParse({
    name: formData.get("name"),
    phone: formData.get("phone"),
    email: formData.get("email"),
    message: formData.get("message"),
  });
  if (!parsed.success) return { ok: false as const, error: "Kontrollera att alla fält är ifyllda." };
  const text = `${parsed.data.name}\n${parsed.data.phone}\n${parsed.data.email}\n${parsed.data.message}`;
  if (textContainsPersonalId(text)) {
    return { ok: false as const, error: "Lämna inte personnummer i meddelandet. Det fylls i när du bokar tid." };
  }
  await saveMessage(parsed.data);
  return { ok: true as const };
}
