# PROPOSED — NOT APPLIED. Saved clients and boats: tables and the one-time import

Branch `clear-testing`. Nothing here was applied. Labels: **Verified** = I ran it (local PGlite replica unless said otherwise), **Read** = I read it in source, **Inferred** = reasoning only.

**Result:** 19 of 19 tests pass. Run: `(cd ../trello_vault && npm install) && cd ../saved_clients && npm test` (it reuses the replica and `node_modules` of `../trello_vault`).
`node tools/verify/saved_clients_mutation.mjs` (it also needs `testing/clients.js`) changes one rule at a time in a copy (38 mutants: the policies, grants, limits, cascades, trigger, the matching rules and their order in the SQL, and the matching rules in `testing/clients.js`) and requires the tests to fail: all 38 are caught.

## Files
| File | What |
|---|---|
| `20261218000000_saved_clients_schema.sql` | `public.clients` and `public.client_boats`, length limits, indexes, `updated_at` triggers, row level security (authenticated only, four policies per table, boats also need the client to be the caller's), grants (authenticated four row privileges; anon none), pre-flight and post-flight. One transaction, idempotent |
| `20261218000100_saved_clients_import.sql` | The one-time import from `public.estimates`, per user. Idempotent. Its match functions sit between two marker lines so the tests can run them on their own |
| `rollback.sql` | Drops both tables. Saved estimates are not touched |
| `test/schema.test.mjs` | 11 tests: privileges, RLS across two users, cascades, limits, trigger, pre-flight, post-flight, rollback |
| `test/import.test.mjs` | 8 tests: the shared matching fixture through the SQL and through `testing/clients.js`, the import, a second run, existing clients, skipped estimates, refusal without the schema |
| `test/fixtures/matching.json` | The one shared fixture: 25 client pairs, 20 boat pairs, 28 estimates for two users (a dealer with three contacts and several boats among them), and the expected clients and boats |
| `test/helpers.mjs`, `package.json` | Helpers (replica, loaders, a JavaScript twin of the import built on the estimator's own functions) |

## Apply order
1. `20261218000000_saved_clients_schema.sql` (creates the tables; until it runs, the estimator hides every saved-clients control and behaves as before).
2. `20261218000100_saved_clients_import.sql`, once. It prints `NOTICE: saved clients import: N clients added, M boats added` and a final row with the table totals. To preview without keeping anything, change its last `commit;` to `rollback;` and run that.

## Expected row counts on today's data (expected, not measured: I have no database access)
- Clients: **12** is the number of distinct clients Atlas counted among the 26 estimates and 4 users. The rule compares company first, so a company that appears with several contacts counts once (the real number can be lower than 12), and a person whose company is typed two ways, or who appears once with a company and once without, can count twice (higher). The preview shows the real number.
- Boats: not derivable from the repo. Same-model boats with no HIN, name or number stay separate when their years differ, so the number is at least what the earlier rule gave; at most one per estimate that has any boat detail (at most 26).
- Run twice: the second run adds 0 and 0 (Verified on the fixture).

## The matching rule (identical in the import SQL and `testing/clients.js`; the shared fixture proves both)
Values are trimmed and compared without regard to case; a HIN and a boat number also lose spaces and dashes; phone numbers compare by their digits.
- **Clients** (per user): two clients are compared on the first identifier both have, in this order, and nothing after it is looked at: 1. company; 2. email; 3. first and last name together with phone digits (both have a first or last name and a phone). Equal there: the same client. Different there: different clients. When they share none of the three: the same client only when all five fields (company, first name, last name, phone digits, email) are equal, blanks included. **Kept:** that all-five-equal rule also covers a client with only a phone number (so a second import adds nothing), instead of a separate phone-only rule.
- **Boats** (under one client): the first identifier both have, in this order: 1. HIN; 2. boat number; 3. boat name, and then make and model must be equal too. Equal there: the same boat; different there: different boats, even if a later identifier matches. When they share none: the same boat only when all six fields (name, make, model, number, year, HIN) are equal. Two boats with the same make and model and different years stay two boats.
- **Import:** estimates newest first; a client or boat takes the details of its newest estimate; a matched row that is already saved is left as it is.
- **Estimator:** the linked client or boat (picked from the list, or kept by a loaded estimate) comes first; the rule is used only when there is no link. On a match the saved client's details become the estimate's, except that an estimate's empty field never replaces a saved value (clearing a field is done in My Account).

## What was tested (Verified, PGlite replica)
- Two users: A cannot read, change or delete B's clients or boats (zero rows touched), cannot insert a row for B, cannot add a boat to B's client, cannot move a boat to B's client; anon is refused on every statement.
- Deleting a client deletes its boats; deleting a user deletes their clients and boats and nobody else's.
- 200 characters per text field and 254 for email are accepted, one more is refused, on insert and on update.
- Schema applied twice; refuses without `update_updated_at()`; its post-flight catches a table left readable by anon; rollback drops both tables twice and applies again afterwards.
- Import fixture: a dealer with three contacts (same company, three emails) is one client with the newest contact's details; its seven boats include two with different HINs and the same number (two boats), a boat saved with a HIN that a later estimate repeats by name, make and model alone (one boat), the same HIN typed with spaces and dashes (one), two nameless boats of the same make and model with different years (two) and two identical nameless boats (one). Also: duplicates (same email in other case, same name and phone digits), a client with a company only, a phone-only client, the same boat in three estimates (the newest gives the details), blank estimates skipped, a client with no boat, two users with the same email (two separate clients), oversize values cut to the limits, an equal `updated_at` (higher id wins). The SQL, the JavaScript and the hand-written expectation agree: 10 clients and 16 boats. A second run adds 0 and 0.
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
