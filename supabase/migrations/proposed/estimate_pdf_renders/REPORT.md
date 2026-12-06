# PROPOSED -- NOT APPLIED: estimate_pdf_renders

This migration was applied on 2026-12-06 as version 20261206143143 and its file now lives in supabase/migrations/.

Render log for the `estimate-pdf` Edge Function. The function counts this table for its per-user limits (3 per rolling minute, 40 per rolling day) and for the shared daily Cloudflare Browser Run budget. Project `rnrzjlfpwxzomupnxikt`.

| File | What |
|---|---|
| `20261205120000_estimate_pdf_renders.sql` | Creates the table, 2 indexes, RLS on with no policies, revokes everything (including from `service_role`), grants select/insert/update/delete to `service_role` only. One transaction, idempotent |
| `rollback.sql` | Drops the table |
| `rehearse_grants.mjs` | Local rehearsal (see below). `node rehearse_grants.mjs` |

## What the table stores

When (`created_at`), which account (`user_id`, cascades when the account is deleted), which view (`summary`, `itemized`, `internal`), the outcome (`started`, `ok`, `failed`, `limited`, `busy`) and how many browser milliseconds Cloudflare reported (`ms`, null until the render ends). **Never** any estimate content, client name, email, phone, address or html. Retention 90 days: the function deletes older rows on every request that reaches the log, whatever its outcome (errors ignored), which matches the approved privacy wording.

`view` is a column name Postgres accepts unquoted here; the rehearsal confirmed it (no quoting needed).

## How the function uses it

Insert first, count after: each request inserts its own `started` row with the service role, then reads the user's rows of the last 24 h and the rows of the current UTC day. The new row is part of the count, so concurrent presses cannot all pass. A refused request marks its row `limited` (per-user) or `busy` (shared budget); a render marks it `ok` or `failed` and stores `ms`. Rows without `ms` count 3 s each, and a `started` row counts 3 s for 150 s. If the insert fails the function answers 503 `db_unavailable` and renders nothing. A refused request still inserts its own row; it is marked limited or busy and never counts, and the per-user read asks only for the statuses that count (started, ok, failed).

## How the grants were verified

**Rehearsed locally, not on the live database.** `rehearse_grants.mjs` runs the migration (twice, to check it is idempotent) and the rollback in a local PGlite Postgres whose default privileges copy Supabase's (new public tables are granted to `anon`, `authenticated` and `service_role`), with a stand-in `auth.users` table. 36 checks, all passed:

- `anon` and `authenticated` have no select, insert, update, delete, truncate, references or trigger, and a plain `select` as either role is refused with 42501.
- `service_role` has select, insert, update and delete, and nothing else (no truncate, references or trigger).
- RLS is enabled, there are no policies, and there are 3 indexes (primary key plus 2).
- `service_role` can insert, read and update a row; `status` defaults to `started`, `ms` to null, `created_at` to now().
- A bad `view`, a bad `status`, `ms` of -1 or 600001, and an unknown `user_id` are all rejected.
- Deleting the user deletes their rows (`on delete cascade`).
- The rollback drops the table.

Not verified: behaviour on the real Supabase database (real default privileges, PostgREST, the real `auth.users`). After applying (Sentinel applies it with apply_migration, only after its code review is CLEAR and Leo says yes; Atlas then re-reads it), read back: the RLS flag; `has_table_privilege` for `anon` and `authenticated` expected false for every privilege; `select grantee, privilege_type from information_schema.role_table_grants where table_name = 'estimate_pdf_renders';` expected to show only `service_role` with SELECT, INSERT, UPDATE and DELETE; the table's access list (select relacl from pg_class where oid = 'public.estimate_pdf_renders'::regclass;), expected exactly {postgres=arwdDxtm/postgres,service_role=arwd/postgres} on the live project (the letter m is the maintain privilege that PostgreSQL 17 adds; the local rehearsal runs an older version and shows arwdDxt), and zero rows in pg_policies for the table; and the security advisors, expected to show exactly ONE new INFO, rls_enabled_no_policy, for public.estimate_pdf_renders (intended: row level security on with no policy refuses the browser keys by design) and nothing else new.

Labels: Verified = I ran it (PGlite replica). Everything about the live database is Not verified.

## Order of events

Apply this migration first, then deploy the function. While the table is missing, `estimate-pdf` fails closed with 503 `db_unavailable`. To undo: deploy the old trello flow or no `estimate-pdf` function, then run `rollback.sql`.

Version name: apply_migration records its own version number (the time of the apply), so the file name here will not match. After the apply, read the recorded version from list_migrations, rename the .sql file to it and move this folder out of proposed/ in a small commit.
