# PROPOSED — NOT APPLIED. Saved clients and boats: tables and the one-time import

Branch `clear-testing`. Nothing here was applied. Labels: **Verified** = I ran it (local PGlite replica unless said otherwise), **Read** = I read it in source, **Inferred** = reasoning only.

**Result:** 19 of 19 tests pass. Run: `(cd ../trello_vault && npm install) && cd ../saved_clients && npm test` (it reuses the replica and `node_modules` of `../trello_vault`).
`node tools/verify/saved_clients_mutation.mjs` (it also needs `testing/clients.js`) changes one rule at a time in a copy (32 mutants: the policies, grants, limits, cascades, trigger, the matching rule and its order in the SQL, and the matching rule in `testing/clients.js`) and requires the tests to fail: all 32 are caught.

## Files
| File | What |
|---|---|
| `20261218000000_saved_clients_schema.sql` | `public.clients` and `public.client_boats`, length limits, indexes, `updated_at` triggers, row level security (authenticated only, four policies per table, boats also need the client to be the caller's), grants (authenticated four row privileges; anon none), pre-flight and post-flight. One transaction, idempotent |
| `20261218000100_saved_clients_import.sql` | The one-time import from `public.estimates`, per user. Idempotent. Its match functions sit between two marker lines so the tests can run them on their own |
| `rollback.sql` | Drops both tables. Saved estimates are not touched |
| `test/schema.test.mjs` | 11 tests: privileges, RLS across two users, cascades, limits, trigger, pre-flight, post-flight, rollback |
| `test/import.test.mjs` | 8 tests: the shared matching fixture through the SQL and through `testing/clients.js`, the import, a second run, existing clients, skipped estimates, refusal without the schema |
| `test/fixtures/matching.json` | The one shared fixture: 22 client pairs, 14 boat pairs, 18 estimates for two users, and the expected clients and boats |
| `test/helpers.mjs`, `package.json` | Helpers (replica, loaders, a JavaScript twin of the import built on the estimator's own functions) |

## Apply order
1. `20261218000000_saved_clients_schema.sql` (creates the tables; until it runs, the estimator hides every saved-clients control and behaves as before).
2. `20261218000100_saved_clients_import.sql`, once. It prints `NOTICE: saved clients import: N clients added, M boats added` and a final row with the table totals. To preview without keeping anything, change its last `commit;` to `rollback;` and run that.

## Expected row counts on today's data (expected, not measured: I have no database access)
- Clients: **12** (the 12 distinct clients Atlas counted among the 26 estimates and 4 users), if each of those 12 is also one client by the matching rule. The rule is stricter than "distinct" in two places (below), so the real number can be higher; the preview shows it.
- Boats: not derivable from the repo. At most one per estimate that has any boat detail (so at most 26) and at least one per client whose estimates carry a boat detail.
- Run twice: the second run adds 0 and 0 (Verified on the fixture).

## The matching rule, and two additions the approved text did not cover
The approved rule is in the header of the import file and in `testing/clients.js`. Two cases made the import add rows on a second run, so the rule has a fourth and a third step:
- **Clients with no name, email or company** (a phone number only): approved rule 3 needs a company. Added: when neither side has a name, an email or a company, equal phone digits (both have a phone) match. Without it each run added another copy of such a client.
- **Boats with only a number and/or year** (no HIN, name, make or model): approved rule 2 needs a name, make or model. Added: when neither side has a HIN, name, make or model, equal number and year match. Without it each run added another copy.
Nothing the approved text decides changes. Both additions are in the fixture and in all three places (SQL, JavaScript, tests).

## What was tested (Verified, PGlite replica)
- Two users: A cannot read, change or delete B's clients or boats (zero rows touched), cannot insert a row for B, cannot add a boat to B's client, cannot move a boat to B's client; anon is refused on every statement.
- Deleting a client deletes its boats; deleting a user deletes their clients and boats and nobody else's.
- 200 characters per text field and 254 for email are accepted, one more is refused, on insert and on update.
- Schema applied twice; refuses without `update_updated_at()`; its post-flight catches a table left readable by anon; rollback drops both tables twice and applies again afterwards.
- Import fixture: duplicates (same email in other case, same name and phone digits, same company), a client with a company only, two boats for one client, the same boat in three estimates (the newest gives the details), same HIN in other case and spacing, blank estimates skipped, a client with no boat, two users with the same email (two separate clients), oversize values cut to the limits, an equal `updated_at` (higher id wins). The SQL, the JavaScript and the hand-written expectation agree: 10 clients and 9 boats.
- A client the estimator already saved is matched, left as it is, and gets only the boats it did not have; no duplicate.

## Not verified / limits
- Not run on the real database (no connection). The replica has no PostgREST and no real Auth; `auth.uid()` is emulated from the JWT claims like the other replicas in this folder.
- Case-insensitive means `lower()` in SQL and `toLowerCase()` in JavaScript. They agree on ASCII (what the fixture and PGlite's locale cover) and on common accented Latin letters on a UTF-8 database; they can differ on a few exotic letters. Trimming is spaces, tabs and line breaks in both.
- `phone` is compared by digits only (any other character is ignored), so `555-1212` and `(555) 1212` match.
- The estimator reads up to the first 1,000 clients and 1,000 boats (PostgREST's default page); more would need paging.

## For Sentinel
- Policies are `to authenticated`; `anon` has no privilege (the replica's default privileges hand every new table to anon, and the schema revokes it, as Supabase does for `public` tables created by the postgres role).
- The `WITH CHECK` of the clients update policy is redundant with the select policy (Postgres also applies the select policy to the new row); it is kept so the intent is in the policy.
- The import runs as the SQL editor's role (RLS bypassed), writes `user_id` explicitly, and creates temporary tables and `pg_temp` functions only.
