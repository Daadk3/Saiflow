# Stream payments (streampay.sa)

Card checkout through Stream's hosted payment page. Off by default: until
`PAYMENT_PROVIDER=stream` is set, nothing changes and Geidea stays the card
provider. Geidea, PayPal and Stripe code is all still in the repo.

## What happens when a buyer pays

1. The buyer fills name and email on the checkout page and presses the button.
2. `POST /api/checkout/stream` records the attempt (a `PaymentSession` row,
   provider `STREAM`), then creates one Stream product and one single-payment
   link for exactly the product's price (less a valid discount code). The
   link lives 30 minutes. The link's amount and currency are checked before
   the buyer is sent to it.
3. The buyer pays on Stream's page and comes back to
   `/api/stream/return/<reference>`, which sends them to `/success?ref=…`.
4. The Order is created only after SaiFlow itself fetches the invoice from
   Stream and it is: completed, in SAR, for this attempt's own link, paid in
   full for exactly the attempt's amount, and not refunded. Three places do
   this same check: the webhook, the return route, and the checkout route
   (when the buyer presses pay again).

Nothing in a webhook body or a return address is trusted. They only tell
SaiFlow to go and look.

## Environment variables

| Name | Value | Notes |
| --- | --- | --- |
| `PAYMENT_PROVIDER` | `stream` | Unset = Geidea, as before. |
| `STREAM_API_KEY` | from the Stream dashboard | Secret. |
| `STREAM_API_SECRET` | from the Stream dashboard | Secret. |
| `STREAM_ENV` | `test` or `production` | Must match the key. Stream is asked (`GET /me`); a mismatch starts nothing. |
| `STREAM_WEBHOOK_SECRET` | the webhook's `secret_key` | Secret. Without it the webhook route answers 503. |

Safety rules built in:

- A **test** key is never used on the production deployment. Production keeps
  Geidea until a live key and `STREAM_ENV=production` are set together. (A
  test payment costs nothing but would still open the file.)
- A **live** key is only used on the production deployment, and only under
  the same `LIVE_PAYMENTS_MODE` / founder-test gates as Geidea.
- `PRE_LAUNCH_MODE=true` still refuses every checkout.

## Webhook

In the Stream dashboard, add a webhook:

- URL: `https://www.saiflow.io/api/webhooks/stream`
- Events: `PAYMENT_SUCCEEDED`, `INVOICE_COMPLETED` (refund events may be
  added too; they are only logged).

The signature header `X-Webhook-Signature: t=…,v1=…` is checked on the raw
body (HMAC-SHA256 of `"{t}.{body}"`). A bad signature answers 401. If Stream
cannot be reached while checking, the route answers 500 so Stream sends the
event again.

Preview deployments sit behind Vercel Authentication, so Stream's webhook
cannot reach them. On Preview the buyer's return confirms the payment
instead; the webhook matters on production, where a buyer might close the tab
before coming back.

## Testing on a Preview deployment

1. Add the five variables above to the **Preview** environment in Vercel
   (`STREAM_ENV=test`, test keys). `STREAM_WEBHOOK_SECRET` can wait: the
   webhook cannot reach a Preview anyway.
2. Pre-launch is on by default on every Preview, and it closes checkout. To
   test, also add `PRE_LAUNCH_MODE=false` to Preview, limited to this PR's
   branch only (the PayPal sandbox branch was tested the same way). Then
   redeploy the branch.
3. Open a product's checkout page. It shows one button that goes to Stream.
4. Pay with one of Stream's sandbox cards (from Stream's docs):
   - paid: Mada `4201 3201 1111 1010`, Visa `4111 1111 1111 1111`
   - declined: Visa `4123 1200 0109 0109`
5. You come back to the status page. A paid test shows the download; a
   declined one does not.

No real money moves with a test key.

The address Stream sends the buyer back to is the site's own
(`NEXTAUTH_URL`). A Preview usually has none set, so there the route uses
Vercel's own address for the branch. It is never taken from the request.

## Going live (later, a separate decision)

1. The privacy policy names Stream (section 4 of `/privacy`). Daad reviews
   the wording before merge.
2. In Vercel **Production**: set `STREAM_API_KEY` / `STREAM_API_SECRET` to the
   live keys, `STREAM_ENV=production`, `STREAM_WEBHOOK_SECRET`, and
   `PAYMENT_PROVIDER=stream`.
3. Do one founder test payment (50 SAR cap applies) before opening to the
   public.

## Rollback

Unset `PAYMENT_PROVIDER` (or set it to anything but `stream`) and redeploy.
Geidea is the card provider again at once. Payments already made through
Stream stay valid: their Orders and downloads keep working.

The database change is one added enum value (`PaymentProvider.STREAM`). It is
harmless to leave in place after a rollback.

## Manual refund checklist (Stream)

Refunds are done by hand for now. Do the steps in this order.

1. **Find the order in SaiFlow.** Match the buyer's email to the order. Note
   the product name, the amount and the date.
2. **Check it qualifies** under `/refunds` (see
   `docs/operations/07_CUSTOMER_SUPPORT.md`).
3. **Refund it in the Stream dashboard.** Find the payment by the buyer's
   email, the product name (the Stream payment link carries the product's
   name), the amount and the date. Refund the full amount.
4. **Remove access in SaiFlow.** There is no button for this yet, and an
   order has no "refunded" state:
   - A file the buyer already downloaded cannot be taken back.
   - The buyer's download link and any hosted access keep working until the
     order row is removed. Removing it is a production database change: it
     needs Daad's yes each time and is done by a developer, never from the
     dashboard.
   - If access should stay (for example the file was broken and the buyer
     keeps the fixed one), write that down instead.
5. **Do not pay it out.** Before any seller payout, check Stream for refunds
   and chargebacks on the orders in it. A refunded order still shows as paid
   in SaiFlow.
6. **Tell the buyer** with the "Refund approved" reply in the support guide.
7. **Log it**: date, order, amount, reason, and whether access was removed.

What the site does by itself today: Stream's refund event is written to the
server log (`refund_event`) and nothing else changes. Automating steps 4 and
5 from that event is a follow-up.

## Known limits

- One Stream product is created per checkout attempt (Stream has no
  amount-only links). They collect in the Stream dashboard's product list.
- Refunds are made by hand in the Stream dashboard. A refund does not remove
  the buyer's access automatically; the refund event is logged.
- Stream create calls are never retried automatically (Stream has no
  idempotency keys), so a network failure shows the buyer "try again".
- PayPal stays the second option, below the Stream button, wherever it is
  configured. While Stream is the card option it is labelled "For buyers
  outside Saudi Arabia". PayPal's own settings are its on/off switch: without
  them the PayPal block is hidden, and no code is removed.
