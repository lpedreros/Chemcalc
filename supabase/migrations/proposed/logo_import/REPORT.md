> APPLIED 2026-12-06 as version 20261206202348; the migration file now lives at `supabase/migrations/20261206202348_logo_import.sql`.
> Functions `logo-import` v1 and `estimate-pdf` v2 were deployed from a396d72 unchanged.

# PROPOSED -- NOT APPLIED: logo_import

Database pieces for the logo copy: the `logo-import` Edge Function (separate commit, NOT deployed) downloads the image at a Pro user's saved Logo URL once, keeps a copy in ChemCalc's own storage and records it on the profile. Project `rnrzjlfpwxzomupnxikt`.

| File | What |
|---|---|
| `20261206190000_logo_import.sql` | Three new `profiles` columns with constraints and one SELECT grant; the `business-logos` bucket; the `logo_import_log` table. One transaction, idempotent |
| `rollback.sql` | Drops the table, the constraints and the three columns, and removes the bucket row only when it is empty (with the live delete guard handled) |
| `rehearse_grants.mjs` | Local PGlite rehearsal (see below). `node rehearse_grants.mjs` |

## What it does

**profiles.** Adds `biz_logo_copy_url` (the copy's public address), `biz_logo_copy_source` (the exact `biz_logo_url` string the copy was made from) and `biz_logo_copied_at`. Constraints: the copy address is null or at most 600 characters and contains `/storage/v1/object/public/business-logos/`; the source is null or at most 2000 characters; the three are all null or all set. `profiles` uses column-level grants (Sentinel Verified live: `authenticated` has column SELECT on 28 columns and column UPDATE on exactly 17, no table-level SELECT or UPDATE; `anon` has REFERENCES only), so the new columns inherit nothing and get exactly one grant: `select` for `authenticated`. No update grant to anyone: a signed-in user cannot point the copy anywhere else; only the service role (the function) writes it.

**Bucket `business-logos`.** Public, 500,000 bytes, `image/png`, `image/jpeg`, `image/gif`, `image/webp`. No policy on `storage.objects`: the service role bypasses row security, a public bucket serves objects by address without a select policy, and without one nobody can list the bucket or upload to it.

**logo_import_log.** Same pattern as `estimate_pdf_renders`: id, user (cascade), status (`started`, `ok`, `failed`, `limited`), a short fixed `reason` code (at most 40 characters), time. RLS on, no policies, everything revoked from `anon`, `authenticated`, `public` and `service_role`, then select/insert/update/delete to `service_role` only. It never stores an address, host, file or image. The function counts it for its limits (3 a minute, 20 a day) and deletes rows older than 90 days.

## How the grants were verified

**Rehearsed locally, not on the live database.** `rehearse_grants.mjs` runs the migration twice (idempotent) and the rollback in a local PGlite Postgres whose default privileges copy Supabase's. 94 checks, all passed (and the whole script was run twice):

- `authenticated` has column SELECT on each of the three new columns and no column UPDATE or INSERT; an update of any one, or all three, is refused with 42501; updating `biz_logo_url` still works; `select *` is still refused (the stand-in has the two Trello secret columns with no grant); `authenticated` still has column UPDATE on exactly 17 columns and no table-level SELECT or UPDATE.
- `anon` can neither read nor write any of the three (42501).
- `service_role` can write and null the three columns.
- Constraints reject: a copy address that is not a `business-logos` address, an address without a source and a time, a source or a time alone, an address over 600 characters, a source over 2000; a source of exactly 2000 is accepted.
- Bucket row: public, 500000, the four types; a drifted bucket is put back by a later run.
- No policy exists on any storage table after the migration.
- `logo_import_log`: `anon` and `authenticated` have no privilege and are refused with 42501 on select and insert; `service_role` has select/insert/update/delete only; RLS on, no policies, 3 indexes; defaults, check constraints and the foreign key work.
- Rollback with a copy of the live delete guard (trigger `protect_buckets_delete` calling `storage.protect_delete`, which refuses a direct delete with 42501 unless `storage.allow_delete_query` is `'true'`): a direct delete is refused; the rollback keeps the bucket while it holds an object, removes it once empty, drops the table, constraints and columns, leaves the setting off afterwards, runs twice, and the migration applies again after it.

**Stand-ins, so NOT verified on the real project:** `profiles` (a subset of its columns with the live grant shape), `auth.users`, `storage.buckets` and `storage.objects`, and the guard trigger (copied from what Sentinel read live, not from the real source). The Postgres version is older than the live one. The live guard trigger is Sentinel-verified by reading it, not by this rehearsal. Objects inside the bucket must be removed through the Storage API before the rollback can remove the bucket row.

## What Sentinel verifies after applying

Read back on the live project: the three columns exist with their constraints; `has_column_privilege` for `authenticated` (SELECT yes, UPDATE no) and `anon` (nothing) on each; the count of `authenticated` column UPDATE grants is still 17; the bucket row (public, 500000, four types); `pg_policies` has no policy for `storage.objects` that applies to this bucket; with the bucket live: an object is readable by its address, listing is refused, an upload by `authenticated` is refused, and an upload of 600,000 bytes or an SVG is refused by the bucket itself; `logo_import_log` access list shows only `service_role`; the security advisors show exactly one new INFO (`rls_enabled_no_policy` for `logo_import_log`).

## Order of events

Apply this migration first, then deploy the function (it fails closed with 503 `db_unavailable` while the table is missing). Part B (the browser, which names the new columns) waits until this is applied. To undo: remove the function, remove the bucket's objects through the Storage API, run `rollback.sql`.

Version name: apply_migration records its own version number, so the file name here will not match; after the apply, rename the file to the recorded version and move this folder out of `proposed/` in a small commit.

Labels: Verified = I ran it (PGlite replica). Everything about the live database is Not verified.
