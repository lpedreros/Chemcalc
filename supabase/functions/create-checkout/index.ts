// supabase/functions/create-checkout/index.ts
// Starts Stripe Checkout for ChemCalc Pro. All logic is in handler.ts, which has no imports and also runs under Node in
// the tests.
//
// verify_jwt is ON: the gateway rejects a missing or malformed token before this code starts, and the handler also asks
// Supabase Auth who the token belongs to.
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY
// Files deployed together: index.ts, handler.ts

import { handle } from './handler.ts';

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      STRIPE_SECRET_KEY: Deno.env.get('STRIPE_SECRET_KEY') ?? '',
    },
    fetch,
  })
);
