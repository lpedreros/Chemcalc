// supabase/functions/logo-import/index.ts
// Copies a Pro user's business logo into ChemCalc's own storage: reads the caller's saved Logo URL from their own profiles row,
// downloads the image once (https only, public internet only, at most 500 KB, PNG/JPEG/GIF/WebP checked by content), keeps the copy in the
// public bucket `business-logos` and records the copy on their profile. Google Drive and Dropbox share links are turned into direct
// download addresses first. The browser calls it with an EMPTY body: nothing the caller sends is used.
// All logic lives in handler.ts (it has no imports, so it also runs under Node for the tests).
//
// NOT DEPLOYED. Sentinel deploys it (deploy_edge_function with verify_jwt ON; CLI form: supabase functions deploy logo-import), only after its code
// review is CLEAR and Leo says yes. Atlas and Forge never deploy.
//   verify_jwt stays ON (the gateway then rejects missing and malformed tokens before this code starts); the handler still
//   verifies the user itself, because the public anon key is also a validly signed project JWT and passes the gateway check.
// Env (provided by the Supabase runtime; nothing to set): SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY. No other secret.
// Needs the migration in supabase/migrations/proposed/logo_import/ (profiles columns, bucket, logo_import_log); fails closed while it is missing.
// Files to deploy together: index.ts, handler.ts
//
// What it never does: take an address, a user id or a file name from the request; fetch from anything but https port 443 on a public website
// name; trust the other server's Content-Type; turn certificate checking off; log an address, query string, host, object path, user id or token.

import { handle } from './handler.ts';

// every IPv4 and IPv6 address of a name. Only "no records" (NotFound) counts as an empty list for either type; any other DNS error for
// EITHER type fails the whole lookup, so a failed AAAA lookup can never let an address through unchecked.
async function resolveHost(host: string): Promise<string[]> {
  const one = async (type: 'A' | 'AAAA'): Promise<string[]> => {
    try {
      return await Deno.resolveDns(host, type, { signal: AbortSignal.timeout(8000) });
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) return [];
      throw e;
    }
  };
  const [a, aaaa] = await Promise.all([one('A'), one('AAAA')]);
  return [...a, ...aaaa];
}

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_ANON_KEY: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    },
    fetch,
    resolveHost,
  })
);
