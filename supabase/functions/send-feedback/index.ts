// send-feedback: emails a calculator's feedback form to ChemCalc through Resend, within daily limits.
// All logic lives in handler.ts (no imports, and the tests run it unchanged under Node); this file only wires in Deno's environment.
//
// verify_jwt is OFF (deploy with --no-verify-jwt): the form works with and without an account, and handler.ts does the checks.
// Environment names: RESEND_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Files deployed together: index.ts, handler.ts
// Table it writes: public.feedback_send_log
import { handle } from './handler.ts';

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      RESEND_API_KEY: Deno.env.get('RESEND_API_KEY') ?? '',
    },
    fetch,
  }),
);
