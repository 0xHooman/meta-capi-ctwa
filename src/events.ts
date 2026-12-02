import { countryFromPhone, hashEmail, hashName, hashPhone, sha256 } from './hash';

/** Meta's standard events. A standard event can be a campaign goal directly;
 *  a custom name first needs a hand-built Custom Conversion. */
export const STANDARD_EVENTS = [
  'Lead', 'Purchase', 'InitiateCheckout', 'AddPaymentInfo', 'CompleteRegistration', 'Schedule',
  'Contact', 'SubmitApplication', 'StartTrial', 'Subscribe', 'AddToCart', 'AddToWishlist',
  'ViewContent', 'Search', 'CustomizeProduct', 'Donate', 'FindLocation',
] as const;

export interface UserData {
  em?: string[];
  ph?: string[];
  fn?: string[];
  ln?: string[];
  country?: string[];
  external_id?: string[];
  /** Meta Lead Ads lead id (not your own id). Gives an exact match. */
  lead_id?: string;
  /** Click-to-WhatsApp click id. NOT hashed: Meta validates it. */
  ctwa_clid?: string;
  /** The Facebook Page connected to the dataset. Required with ctwa_clid. */
  page_id?: string;
}

export interface CapiEvent {
  event_name: string;
  event_time: number;
  event_id?: string;
  action_source: 'system_generated' | 'crm' | 'business_messaging' | 'phone_call' | 'website';
  messaging_channel?: 'whatsapp' | 'messenger' | 'instagram';
  user_data: UserData;
  custom_data?: Record<string, unknown>;
}

export interface Person {
  /** Your own id for the person/lead. Hashed into external_id. */
  id: string;
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  /** Meta Lead Ads lead id, if the lead came from a lead form. */
  metaLeadId?: string | null;
}

export interface MatchOptions {
  /** Prefix for 10-digit local numbers, e.g. '91'. */
  defaultCountryCode?: string;
}

/** Everything Meta can match a person on, hashed where Meta requires it. */
export function buildUserData(p: Person, opts: MatchOptions = {}): UserData {
  const em = hashEmail(p.email);
  const ph = hashPhone(p.phone, opts.defaultCountryCode);
  const fullPhone = opts.defaultCountryCode && String(p.phone ?? '').replace(/\D/g, '').length === 10
    ? opts.defaultCountryCode + String(p.phone).replace(/\D/g, '')
    : p.phone;
  const country = countryFromPhone(fullPhone);
  return {
    external_id: [sha256(p.id)],
    ...(em ? { em: [em] } : {}),
    ...(ph ? { ph: [ph] } : {}),
    ...hashName(p.name),
    ...(country ? { country: [sha256(country)] } : {}),
    ...(p.metaLeadId ? { lead_id: p.metaLeadId } : {}),
  };
}

/**
 * A stable id for one logical event. Meta drops a second event with the same
 * event_name + event_id, so a retry - or the same sale reported twice - is
 * collapsed instead of counted again. Including the amount already reported
 * makes a genuinely NEW payment get a new id.
 */
export function eventId(personId: string, eventName: string, alreadyReported = 0): string {
  return sha256(`${personId}:${eventName}:${Math.round(alreadyReported * 100)}`);
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * A CRM-stage event ("Lead", "Schedule", a custom funnel name...).
 * Matched on hashed contact details only, which Meta scores lower than a
 * click id. Use buildWhatsAppPurchase for money on click-to-WhatsApp leads.
 */
export function buildCrmEvent(args: {
  eventName: string;
  person: Person;
  value?: number;
  currency?: string;
  eventTime?: number;
  sourceName?: string;
  match?: MatchOptions;
}): CapiEvent {
  if (args.eventName === 'Purchase' && !(args.value && args.value > 0)) {
    throw new Error('Purchase needs a positive value; Meta rejects it otherwise');
  }
  return {
    event_name: args.eventName,
    event_time: args.eventTime ?? nowSeconds(),
    event_id: eventId(args.person.id, args.eventName),
    action_source: 'system_generated',
    user_data: buildUserData(args.person, args.match),
    custom_data: {
      event_source: 'crm',
      lead_event_source: args.sourceName || 'crm',
      ...(args.value ? { value: args.value, currency: args.currency || 'USD' } : {}),
    },
  };
}

/**
 * A Purchase attributed to the click-to-WhatsApp ad the customer tapped.
 *
 * Rules Meta enforces (each one a rejection if missed):
 *  - action_source 'business_messaging' + messaging_channel 'whatsapp'
 *  - page_id of the Page connected to the dataset
 *  - a REAL ctwa_clid (from the referral block of the customer's first message)
 *  - a standard event name ('Purchase', not a custom "Closed Won")
 *
 * Money is reported as the DELTA since the last report: a customer who pays
 * half now and half later is one customer with two part-payments, never two
 * full-price purchases. Returns null when there is nothing new to report.
 */
export function buildWhatsAppPurchase(args: {
  ctwaClid: string;
  pageId: string;
  person: Person;
  /** Everything this person has paid so far, in `currency`. */
  paidTotal: number;
  /** What earlier successful reports already told Meta. */
  alreadyReported: number;
  currency: string;
  eventTime?: number;
  match?: MatchOptions;
}): CapiEvent | null {
  if (!args.ctwaClid?.trim()) throw new Error('ctwaClid is required');
  if (!args.pageId?.trim()) throw new Error('pageId is required for business_messaging events');
  const delta = Math.round((args.paidTotal - args.alreadyReported) * 100) / 100;
  if (!(delta > 0)) return null;
  return {
    event_name: 'Purchase',
    event_time: args.eventTime ?? nowSeconds(),
    event_id: eventId(args.person.id, 'Purchase', args.alreadyReported),
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: {
      ...buildUserData(args.person, args.match),
      ctwa_clid: args.ctwaClid.trim(),
      page_id: args.pageId,
    },
    custom_data: { value: delta, currency: args.currency },
  };
}

/**
 * Which stream should carry a person's money?
 *
 * If the person has a click id, ONLY the WhatsApp stream reports revenue;
 * the CRM stream may still send milestones but without a value. Reporting the
 * value on both is how one sale gets counted twice. Deciding on a fact that
 * does not change mid-request (has a click id or not) - rather than a shared
 * "already reported" total - also avoids a race when both fire concurrently.
 */
export function moneyStream(hasCtwaClid: boolean): 'whatsapp' | 'crm' {
  return hasCtwaClid ? 'whatsapp' : 'crm';
}
