"use server";

import { journal } from "@/lib/journal";

const closedError = "Onlinebokningen är stängd. Ring kliniken om du behöver en tid.";

export async function reserveTime(_input?: unknown, _ip?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  return { ok: false, error: closedError };
}

export async function cancelHold(id: string) {
  if (id) await journal.release(id);
}

export async function completeBooking(_formData?: FormData): Promise<{ ok: true; booking: { id: string; serviceName: string; date: string; time: string; minutes: number; name: string; journalRef?: string } } | { ok: false; error: string }> {
  return { ok: false, error: closedError };
}
