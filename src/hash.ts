import { createHash } from 'node:crypto';

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Lowercase + trim, then SHA-256. null for empty input, so empty hashes are never sent. */
export function hashEmail(email?: string | null): string | null {
  const norm = String(email ?? '').trim().toLowerCase();
  return norm ? sha256(norm) : null;
}

/**
 * Digits only, WITH the country code and no '+', then SHA-256.
 * Meta matches on the full international number, so a bare 10-digit local
 * number will not match; pass `defaultCountryCode` to prefix one.
 */
export function hashPhone(phone?: string | null, defaultCountryCode?: string): string | null {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (defaultCountryCode && digits.length === 10) digits = defaultCountryCode + digits;
  return digits.length >= 10 ? sha256(digits) : null;
}

/** First / last name as Meta wants them: split on whitespace, lowercased, hashed. */
export function hashName(fullName?: string | null): { fn?: string[]; ln?: string[] } {
  const parts = String(fullName ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  const out: { fn?: string[]; ln?: string[] } = { fn: [sha256(parts[0])] };
  if (parts.length > 1) out.ln = [sha256(parts.slice(1).join(' '))];
  return out;
}

/**
 * Two-letter country from the dialling code, read rather than assumed: an
 * unknown code returns null and nothing is sent, which costs nothing.
 * Longest prefix wins (971 before 91 before 1...).
 */
const DIAL_CODES: [string, string][] = [
  ['971', 'ae'], ['966', 'sa'], ['974', 'qa'], ['968', 'om'], ['965', 'kw'], ['973', 'bh'],
  ['977', 'np'], ['880', 'bd'], ['91', 'in'], ['94', 'lk'], ['92', 'pk'], ['65', 'sg'],
  ['60', 'my'], ['62', 'id'], ['63', 'ph'], ['66', 'th'], ['61', 'au'], ['64', 'nz'],
  ['44', 'gb'], ['49', 'de'], ['33', 'fr'], ['27', 'za'], ['234', 'ng'], ['254', 'ke'],
  ['1', 'us'],
];

export function countryFromPhone(phone?: string | null): string | null {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  const hit = DIAL_CODES.filter(([code]) => digits.startsWith(code)).sort((a, b) => b[0].length - a[0].length)[0];
  return hit ? hit[1] : null;
}
