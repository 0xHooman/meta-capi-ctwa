# meta-capi-ctwa

[![CI](https://github.com/0xHooman/meta-capi-ctwa/actions/workflows/ci.yml/badge.svg)](https://github.com/0xHooman/meta-capi-ctwa/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white) ![deps](https://img.shields.io/badge/dependencies-0-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

Report CRM conversions to **Meta's Conversions API**, including purchases from **click-to-WhatsApp ads** attributed by `ctwa_clid`. It deduplicates events and handles part-payments without counting a sale twice. There are no runtime dependencies.

It was extracted from a production CRM where almost every customer arrives by tapping a WhatsApp ad.

## Why click-to-WhatsApp needs special handling

A sale reported the ordinary CRM way is matched only on a hashed phone or email, and Meta scores that match poorly. The one thing that ties a WhatsApp customer to the ad they tapped is the **`ctwa_clid`** in the referral block of their first message. Meta accepts it only on a `business_messaging` event. Each of these was learned from a rejection:

- `action_source: 'business_messaging'` and `messaging_channel: 'whatsapp'`
- `page_id` of the Facebook Page connected to the dataset ("no Page associated")
- a **real** click id; an invented one is refused ("invalid ctwa_clid")
- a **standard** event name: `Purchase` works, a custom `Closed Won` is refused

## What it gets right

- **Part-payments.** `buildWhatsAppPurchase` reports only the money that's new since the last report. A customer who pays half now and half later is one buyer with two part-payments, not two full-price purchases.
- **Deduplication.** `event_id` is derived from the person, the event and the amount already reported. A retry gets the same id, so Meta drops it, and a genuinely new payment gets a new one.
- **One stream for money.** If a person has a click id, only the WhatsApp stream carries revenue (`moneyStream`). Putting the value on both a CRM milestone and the Purchase is how one sale gets counted twice.
- **Matching and privacy.** Email, phone and name are normalised and SHA-256 hashed. The country comes from the dialling code rather than being assumed. Your own id is hashed into `external_id`.
- **The client never throws.** An attribution ping should never fail the payment or stage change behind it. The access token goes in the request body, not the URL, so it stays out of access logs.

## Use

```ts
import { CapiClient, buildWhatsAppPurchase, buildCrmEvent } from 'meta-capi-ctwa';

const capi = new CapiClient({
  datasetId: process.env.META_DATASET_ID!,
  accessToken: process.env.META_CAPI_TOKEN!,
  // testEventCode: 'TEST12345',   // Test Events tab only, while you verify
});

// When a payment is recorded:
const event = buildWhatsAppPurchase({
  ctwaClid: lead.ctwaClid,            // saved from the customer's first WhatsApp message
  pageId: process.env.META_PAGE_ID!,
  person: { id: lead.id, phone: lead.phone, email: lead.email, name: lead.name },
  paidTotal: await sumPayments(lead.id),
  alreadyReported: await sumReportedToMeta(lead.id),   // your own log of successful sends
  currency: 'INR',
});
if (event) {
  const res = await capi.send([event]);
  if (res.success) await logReported(lead.id, event.custom_data!.value as number);
}

// A funnel milestone for a lead without a click id:
await capi.send([buildCrmEvent({ eventName: 'Schedule', person: { id: lead.id, phone: lead.phone } })]);
```

You keep the "already reported" tally in your own database, so the library makes no assumptions about storage.

## Test

```bash
npm install
npm test
```

## Licence

MIT
