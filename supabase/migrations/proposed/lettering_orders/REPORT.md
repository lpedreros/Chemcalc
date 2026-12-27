# PROPOSED -- NOT APPLIED: lettering_orders

Tables and database functions for lettering orders, vinyl stock and the Trello settings (functions `lettering-order`
and `lettering-file`, page `lettering-orders.html`). Project `rnrzjlfpwxzomupnxikt`.

| File | What |
|---|---|
| `20261228090000_lettering_orders.sql` | `lettering_orders`, `lettering_colors`, `lettering_stock_changes`, `lettering_settings`, the number sequence (from 1001), row level security with owner-only policies, and `lettering_save_order`, `lettering_claim`, `lettering_take_vinyl`, `lettering_cancel_order`, `lettering_stock` |
| `rollback.sql` | Drops all of it, orders and stock included |
| `rehearse_grants.mjs` | Local rehearsal: `node rehearse_grants.mjs` |

## Verified in the rehearsal (PGlite with Supabase's default privileges and `auth.jwt()`; 72 checks passed)

- Runs twice without error; row level security is on for all four tables; `anon` has no privilege on any of them.
- `service_role`: select and update on orders, select on the other three; inserts and stock changes go through the functions.
- A signed-in account that is not the owner sees no rows, deletes nothing, writes no setting and changes no stock, also
  when `user_metadata.role` says owner. The owner reads, deletes orders, writes settings and changes stock.
- Order numbers, the same id twice, the three daily limits, hashes cleared after 30 days.
- Vinyl comes off once, a new color ends below zero, cancel puts back exactly what was taken, once.
- The rollback drops the tables, functions and sequence.

Not verified: the real Supabase database and PostgREST.

## After applying, by hand

1. Set `app_metadata.role` to `owner` on the owner's account (Sentinel).
2. Insert the one row of `lettering_settings`: `trello_user` (the account whose saved Trello connection is used),
   `board_id`, `list_order` (Estimate Approved), `list_request` (Need To Estimate), `accepted_lists` (Estimate Approved,
   In Progress, Work Completed, Billed, Paid by Client), `list_cancelled`, `label_id` (the label "Vinyl"). No id is in
   the repo. Without the row no card is made and the shop's email carries the files.

## Deploy order

Apply this migration, deploy `lettering-file` and `lettering-order` (both `--no-verify-jwt`), then upload the site with
the 16 `.ttf` files. `lettering-order` also needs the secret `RESEND_API_KEY` (already set for the other email
functions of the project).
