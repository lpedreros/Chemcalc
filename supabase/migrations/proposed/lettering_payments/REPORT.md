# PROPOSED -- NOT APPLIED: lettering_payments

Online payment for lettering orders (functions `lettering-order` and `stripe-webhook`, pages `lettering.html`,
`lettering-pay.html`, `lettering-orders.html`). Project `rnrzjlfpwxzomupnxikt`. Run after `lettering_orders`.

| File | What |
|---|---|
| `20261228120000_lettering_payments.sql` | New columns on `lettering_orders` and `lettering_settings`, the table `lettering_payments` with row level security, `lettering_save_order` (waiting orders have their own limits) and `lettering_mark_paid`. One paste, safe to run twice, no `drop` and no `delete` |
| `rollback.sql` | Puts the save function back and removes the table and the new columns, the payments in them included |
| `rehearse_payments.mjs` | Local rehearsal: `node rehearse_payments.mjs` |

## Verified in the rehearsal (PGlite with Supabase's default privileges and `auth.jwt()`; 48 checks passed)

- On top of orders and settings already there: runs twice, those rows are unchanged and are not waiting or priced.
- `anon` has nothing on `lettering_payments`; a signed-in account reads it only when it is the owner and writes nothing;
  `service_role` selects, inserts and updates; only `service_role` runs the two functions.
- Waiting orders: 8 for one address, 8 for one network address, 40 in all, counted apart from the 3, 4 and 10.
- A waiting order is not handed out by `lettering_claim`.
- `lettering_mark_paid`: "first" once, then "again"; "check" for a cancelled order, an order that is gone, a part paid
  twice, more than was left, or a difference passed in; part of the price leaves the order waiting.
- One open payment for an order; a payment stays when its order is deleted.
- The rollback runs twice, and the migration applies again after it.

Not verified: the real Supabase database and PostgREST, and two callers of `lettering_mark_paid` at the same instant
(PGlite runs one statement at a time). The function locks the order row and then the payment row before it reads the
payment's state.

## After applying, by hand

Name the board's list for sent estimates, if price requests are to move there when a link is sent:

    update public.lettering_settings set list_sent = '<the list id read from the board>';

## Secrets `lettering-order` needs

`STRIPE_SECRET_KEY` (live, already used by `create-checkout` and `stripe-webhook`) and `STRIPE_TEST_SECRET_KEY` (test).
A restricted key needs write access to Checkout Sessions and Customers and read access to PaymentIntents and Charges.

## In Stripe, before the first payment

Stripe Tax adds tax only where a registration is recorded: set the business address and the Florida registration in
live mode and in test mode.

## Deploy order

1. Apply this migration. The functions now deployed go on as before.
2. Set `STRIPE_TEST_SECRET_KEY`.
3. Deploy `lettering-file`, then `lettering-order` (both `--no-verify-jwt`; four files for `lettering-order`:
   `index.ts`, `handler.ts`, `payments.ts`, `rules.ts`).
4. Deploy `stripe-webhook` (`--no-verify-jwt`).
5. Upload the site.
