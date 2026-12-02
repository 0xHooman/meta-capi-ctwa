import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCrmEvent,
  buildUserData,
  buildWhatsAppPurchase,
  CapiClient,
  countryFromPhone,
  eventId,
  hashEmail,
  hashPhone,
  moneyStream,
  sha256,
} from '../src/index';

test('emails are normalised before hashing', () => {
  assert.equal(hashEmail('  Jane@Example.COM '), sha256('jane@example.com'));
  assert.equal(hashEmail(''), null);
});

test('phones: digits only, country code required', () => {
  assert.equal(hashPhone('+91 98765-43210'), sha256('919876543210'));
  assert.equal(hashPhone('9876543210', '91'), sha256('919876543210'));
  assert.equal(hashPhone('12345'), null);
});

test('country comes from the longest matching dialling code', () => {
  assert.equal(countryFromPhone('+971 50 123 4567'), 'ae');
  assert.equal(countryFromPhone('919876543210'), 'in');
  assert.equal(countryFromPhone('14155550100'), 'us');
  assert.equal(countryFromPhone('999'), null);
});

test('user data hashes names and includes the country', () => {
  const u = buildUserData({ id: 'L1', name: 'Asha Rani Devi', phone: '9876543210' }, { defaultCountryCode: '91' });
  assert.deepEqual(u.fn, [sha256('asha')]);
  assert.deepEqual(u.ln, [sha256('rani devi')]);
  assert.deepEqual(u.country, [sha256('in')]);
  assert.deepEqual(u.external_id, [sha256('L1')]);
  assert.equal(u.em, undefined);
});

test('event ids are stable, and change when new money arrives', () => {
  assert.equal(eventId('L1', 'Purchase', 500), eventId('L1', 'Purchase', 500));
  assert.notEqual(eventId('L1', 'Purchase', 0), eventId('L1', 'Purchase', 500));
});

test('WhatsApp purchase reports only the new money', () => {
  const person = { id: 'L1', phone: '919876543210' };
  const first = buildWhatsAppPurchase({ ctwaClid: 'clid', pageId: 'p', person, paidTotal: 500, alreadyReported: 0, currency: 'INR' });
  const second = buildWhatsAppPurchase({ ctwaClid: 'clid', pageId: 'p', person, paidTotal: 1000, alreadyReported: 500, currency: 'INR' });
  assert.equal(first?.custom_data?.value, 500);
  assert.equal(second?.custom_data?.value, 500);
  assert.notEqual(first?.event_id, second?.event_id);
  assert.equal(first?.action_source, 'business_messaging');
  assert.equal(first?.messaging_channel, 'whatsapp');
  assert.equal(first?.user_data.ctwa_clid, 'clid');
});

test('nothing new to report returns null', () => {
  assert.equal(
    buildWhatsAppPurchase({ ctwaClid: 'c', pageId: 'p', person: { id: 'L' }, paidTotal: 500, alreadyReported: 500, currency: 'INR' }),
    null,
  );
});

test('WhatsApp purchase refuses a missing click id or Page', () => {
  assert.throws(() => buildWhatsAppPurchase({ ctwaClid: '', pageId: 'p', person: { id: 'L' }, paidTotal: 1, alreadyReported: 0, currency: 'INR' }), /ctwaClid/);
  assert.throws(() => buildWhatsAppPurchase({ ctwaClid: 'c', pageId: '', person: { id: 'L' }, paidTotal: 1, alreadyReported: 0, currency: 'INR' }), /pageId/);
});

test('a CRM Purchase without a value is refused up front', () => {
  assert.throws(() => buildCrmEvent({ eventName: 'Purchase', person: { id: 'L' } }), /positive value/);
  assert.equal(buildCrmEvent({ eventName: 'Lead', person: { id: 'L' } }).action_source, 'system_generated');
});

test('money goes to exactly one stream', () => {
  assert.equal(moneyStream(true), 'whatsapp');
  assert.equal(moneyStream(false), 'crm');
});

test('client sends the token in the body and reports success', async () => {
  let seen: { url: string; body: any } | null = null;
  const client = new CapiClient({
    datasetId: '123',
    accessToken: 'secret-token',
    testEventCode: 'TEST1',
    fetch: (async (url: string, init: any) => {
      seen = { url, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ events_received: 1, fbtrace_id: 'abc' }), { status: 200 });
    }) as any,
  });
  const res = await client.send([buildCrmEvent({ eventName: 'Lead', person: { id: 'L' } })]);
  assert.equal(res.success, true);
  assert.equal(res.eventsReceived, 1);
  assert.ok(!seen!.url.includes('secret-token'));
  assert.equal(seen!.body.access_token, 'secret-token');
  assert.equal(seen!.body.test_event_code, 'TEST1');
});

test('client never throws on API or network errors', async () => {
  const bad = new CapiClient({
    datasetId: '1', accessToken: 't',
    fetch: (async () => new Response(JSON.stringify({ error: { message: 'invalid ctwa_clid' } }), { status: 400 })) as any,
  });
  assert.deepEqual((await bad.send([buildCrmEvent({ eventName: 'Lead', person: { id: 'L' } })])).reason, 'invalid ctwa_clid');

  const down = new CapiClient({ datasetId: '1', accessToken: 't', fetch: (async () => { throw new Error('ECONNRESET'); }) as any });
  assert.equal((await down.send([buildCrmEvent({ eventName: 'Lead', person: { id: 'L' } })])).success, false);
});
