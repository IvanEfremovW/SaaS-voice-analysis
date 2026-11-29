// The same phone check as data_provider's (data_provider/app/modules/data/call/phone.ts), which decides what is
// saved. Here it lets the person see the mistake, and the format the number gets, before the recording is sent.

export const PHONE_RULE = 'Номер телефона: 11–13 цифр с кодом страны, например +7 900 123-45-67 или 8 900 123 45 67';

/**
 * The number as "+<country code> XXX XXX XX-XX", or null if it isn't a phone number. Spaces, "-", "(", ")" and "."
 * between the digits are fine; without "+", 8 at the start of 11 digits is +7, and 10 digits get +7.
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
