// A phone number in one format, "+7 900 123 45-67", however it was typed: with spaces, "-", "(", ")" or "."
// between the digits or none at all, and with "8" instead of "+7". The web upload form checks it the same way
// (web/frontend/src/phone.ts) so the person sees the mistake before the recording is sent.

/** What the error says, with examples of what is accepted. */
export const PHONE_RULE = 'Номер телефона: 11–13 цифр с кодом страны, например +7 900 123-45-67 или 8 900 123 45 67';

/**
 * The number as "+<country code> XXX XXX XX-XX" (the last ten digits, the code is what comes before them),
 * or null if it isn't a phone number. Without "+": 11 digits starting with 8 are a Russian number written with
 * 8 instead of +7, and 10 digits are a Russian number without its code.
 */
export function formatPhone(input: string): string | null {
  const text = input.trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, '');
  if (!text.startsWith('+')) {
    if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
    else if (digits.length === 10) digits = `7${digits}`;
  }
  if (digits.length < 11 || digits.length > 13 || digits.startsWith('0')) return null;
  const code = digits.slice(0, -10);
  const n = digits.slice(-10);
  return `+${code} ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)}-${n.slice(8)}`;
}
