// supabase/functions/estimate-pdf/index.ts
// Makes the PDF for "Add to Trello": checks the sign-in and Pro plan, refuses unsafe or cost-revealing estimate pages,
// limits renders per user and per day, renders the page with Cloudflare Browser Run and returns the PDF as base64.
// All logic lives in handler.ts (it has no imports, so it also runs under Node for the tests).
//
// NOT DEPLOYED. Sentinel deploys it (deploy_edge_function with verify_jwt on; CLI form: supabase functions deploy estimate-pdf), only after its code review is CLEAR and Leo says yes. Atlas never deploys.
//   verify_jwt stays ON (the gateway then rejects missing and malformed tokens before this code starts); the handler still
//   verifies the user itself, because the public anon key is also a validly signed project JWT and passes the gateway check.
// Env:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY   provided by the Supabase runtime; nothing to set
//   CF_ACCOUNT_ID, CF_API_TOKEN                                  Edge Function secrets, set by Leo in the Supabase dashboard
// Needs the table from supabase/migrations/proposed/estimate_pdf_renders/ (fails closed with 503 db_unavailable while it is missing).
// Files to deploy together: index.ts, handler.ts
//
// What it never does: run script, fetch an address the caller chose, accept a title / user id / Cloudflare option from the caller,
// relay Cloudflare's reply body, or log the html, a name, an email, a phone, a user id, a token, an account id or a URL.

import { handle } from './handler.ts';

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      CF_ACCOUNT_ID: Deno.env.get('CF_ACCOUNT_ID') ?? '',
      CF_API_TOKEN: Deno.env.get('CF_API_TOKEN') ?? '',
    },
    fetch,
  })
);
