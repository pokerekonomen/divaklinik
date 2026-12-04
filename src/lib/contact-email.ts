type ContactMessage = { name: string; phone: string; email: string; message: string };

// Utskicket är avstängt. Funktionen anropar inte Resend.
export async function emailContactMessage(_input: ContactMessage) {
  return false;
}
