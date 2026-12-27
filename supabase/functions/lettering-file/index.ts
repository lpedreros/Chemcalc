// supabase/functions/lettering-file/index.ts
// Makes the cut or print PDF for one piece of a lettering order.
// The request handling is in handler.ts, the drawing in draw.mjs; both run under Node for the tests.
//
// Deploy:  supabase functions deploy lettering-file --no-verify-jwt
//          verify_jwt is OFF: the handler itself accepts only the service role key or the owner's sign-in.
// Env (both are provided by the Supabase runtime; nothing to set):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Files to deploy together: index.ts, handler.ts, rules.ts, draw.mjs, lib/clipper2.mjs, lib/harfbuzz.mjs,
//   lib/harfbuzz-glue.mjs, lib/harfbuzz-wasm.mjs, lib/LICENSES.txt
// Needs the 16 .ttf files on the site in /vendor/lettering-fonts/.

import { handle } from './handler.ts';
import { readDesign } from './rules.ts';
import { drawPiece } from './draw.mjs';

const fonts = new Map<string, Uint8Array>();

Deno.serve((req: Request) =>
  handle(req, {
    env: {
      SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    },
    fetch,
    readDesign,
    draw: drawPiece,
    fonts,
  })
);
