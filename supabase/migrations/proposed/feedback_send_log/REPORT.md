# PROPOSED -- NOT APPLIED: feedback_send_log

Table for the `send-feedback` function's daily limits. It holds a time and, for a signed-in caller, a SHA-256 hash of the account id. No address, no IP, no message text. Project `rnrzjlfpwxzomupnxikt`.

| File | What |
|---|---|
| `20261227120000_feedback_send_log.sql` | Creates the table and 2 indexes, RLS on with no policies, revokes everything, grants select/insert/delete to `service_role` |
| `rollback.sql` | Drops the table |
| `rehearse_grants.mjs` | Local rehearsal on a PGlite Postgres with Supabase's default privileges. `node rehearse_grants.mjs` |

The rehearsal runs the migration twice and then the rollback: `anon` and `authenticated` have no privilege and are refused with 42501, `service_role` has select, insert and delete only, RLS is on with no policies. It does not touch the live database.

After applying, this should list only `service_role`, with SELECT, INSERT and DELETE:

```sql
select grantee, privilege_type from information_schema.role_table_grants where table_name = 'feedback_send_log';
```

## Release order

1. Apply this migration.
2. Deploy `send-feedback` (`index.ts` and `handler.ts`) with `verify_jwt` off.
3. Upload the site files.

The function answers 503 and sends nothing while the table is missing. The site's earlier `feedback.js` works with the new function, and the new `feedback.js` works with the earlier function.

## The limits

Over any rolling 24 hours: 5 emails from visitors without an account (all of them together), 3 per signed-in account, 10 from all signed-in accounts together. Each request inserts its own row first and counts after, with its own row in the count, and a refused request deletes its row. `send-feedback` never writes to `email_send_log`.
