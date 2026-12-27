// supabase/functions/stripe-webhook/index.ts
// Keeps a profile's plan in step with its Stripe subscription. All logic is in handler.ts, which has no imports and also
// runs under Node in the tests.
//
// verify_jwt is OFF: Stripe sends no sign-in token. The handler accepts a request only with a valid Stripe signature.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
// Files deployed together: index.ts, handler.ts

import { handle } from './handler.ts';

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      STRIPE_SECRET_KEY: Deno.env.get('STRIPE_SECRET_KEY') ?? '',
      STRIPE_WEBHOOK_SECRET: Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '',
    },
    fetch,
  })
);
