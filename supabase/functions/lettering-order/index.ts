// supabase/functions/lettering-order/index.ts
// Takes a lettering order, keeps it, and does what follows: the thank-you, the cut files, the vinyl stock, the Trello
// card and the shop's email; also the owner's actions on the orders.
// The request handling is in handler.ts, which runs under Node for the tests.
//
// Deploy:  supabase functions deploy lettering-order --no-verify-jwt
//          verify_jwt is OFF: visitors order without an account; the owner's actions check the sign-in in the handler.
// Env (the first two are provided by the Supabase runtime): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
//   STRIPE_SECRET_KEY (live), STRIPE_TEST_SECRET_KEY (orders from testing.chemcalc.co)
// Files to deploy together: index.ts, handler.ts, payments.ts, rules.ts
// Tables it writes: lettering_orders, lettering_colors, lettering_stock_changes (migration lettering_orders),
//   lettering_payments (migration lettering_payments)
// Calls: lettering-file, Resend, Stripe, Trello (with the saved connection named in lettering_settings)

import { handle } from './handler.ts';
import * as rules from './rules.ts';

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      RESEND_API_KEY: Deno.env.get('RESEND_API_KEY') ?? '',
      STRIPE_SECRET_KEY: Deno.env.get('STRIPE_SECRET_KEY') ?? '',
      STRIPE_TEST_SECRET_KEY: Deno.env.get('STRIPE_TEST_SECRET_KEY') ?? '',
    },
    fetch,
    rules,
    background: (work) => { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work); },
  })
);
