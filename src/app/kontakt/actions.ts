"use server";

export async function sendMessage(_formData?: FormData) {
  return { ok: false as const, error: "Formuläret är stängt. Ring kliniken om du vill nå oss." };
}
