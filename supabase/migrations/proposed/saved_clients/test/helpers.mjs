// PROPOSED -- NOT APPLIED. Shared helpers for the saved clients rehearsal: the PGlite replica of ../../trello_vault/test/replica.mjs
// (Supabase roles, auth.users, auth.uid(), default privileges that hand every new table to anon/authenticated/service_role)
// plus public.update_updated_at() and a public.estimates with the columns the import reads.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { freshDb, runScript, asRole } from '../../trello_vault/test/replica.mjs';

export { runScript, asRole };
export const DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = join(DIR, '..', '..', '..', '..');
export const SCHEMA = readFileSync(join(DIR, '20261218000000_saved_clients_schema.sql'), 'utf8');
export const IMPORT = readFileSync(join(DIR, '20261218000100_saved_clients_import.sql'), 'utf8');
export const ROLLBACK = readFileSync(join(DIR, 'rollback.sql'), 'utf8');
export const FIXTURE = JSON.parse(readFileSync(join(DIR, 'test', 'fixtures', 'matching.json'), 'utf8'));
export const MATCH_FUNCTIONS = (() => {
  const a = IMPORT.indexOf('-- >>> MATCH FUNCTIONS BEGIN');
  const b = IMPORT.indexOf('-- <<< MATCH FUNCTIONS END');
  if (a < 0 || b < 0) throw new Error('match function markers not found in the import file');
  return IMPORT.slice(IMPORT.indexOf('\n', a) + 1, b);
})();
export const rows = async (db, sql, p = []) => (await db.query(sql, p)).rows;

const SUPPORT = `
create function public.update_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end; $$ language plpgsql;
create table public.estimates (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  user_id uuid references auth.users(id) on delete cascade,
  customer_first text, customer_last text, customer_phone text, customer_email text,
  boat_name text, boat_make text, boat_model text, hin text,
  estimate_data jsonb
);`;

export const USERS = { a: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };

/** A fresh database with two users (auth.users + profiles) and public.estimates. */
export async function baseDb({ schema = true } = {}) {
  const db = await freshDb({ rows: { [USERS.a]: {}, [USERS.b]: {} }, noProfileUser: false });
  await db.exec(SUPPORT);
  if (schema) {
    const r = await runScript(db, SCHEMA);
    if (!r.ok) throw new Error('schema failed: ' + r.message);
  }
  return db;
}

export async function loadEstimates(db, estimates) {
  for (const e of estimates) {
    await db.query(
      `insert into public.estimates (id, user_id, updated_at, customer_first, customer_last, customer_phone, customer_email, boat_name, boat_make, boat_model, hin, estimate_data)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [e.id, e.user_id, e.updated_at, e.customer_first, e.customer_last, e.customer_phone, e.customer_email, e.boat_name, e.boat_make, e.boat_model, e.hin,
       e.estimate_data === null ? null : JSON.stringify(e.estimate_data)]);
  }
}

/** The estimator's own matching code (testing/clients.js), loaded with no browser around it. */
export function loadClientsJs() {
  const src = readFileSync(join(REPO, 'testing', 'clients.js'), 'utf8');
  const ctx = vm.createContext({ console, Promise, estimateClientName: (c, f, l) => (String(c || '').trim() || [f, l].filter(Boolean).join(' ')) });
  vm.runInContext(src, ctx);
  return ctx;
}

const CF = ['company', 'first_name', 'last_name', 'phone', 'email'];
const BF = ['name', 'make', 'model', 'number', 'year', 'hin'];
const blank = (o, fields) => Object.fromEntries(fields.map((f) => [f, o[f] == null ? '' : String(o[f])]));

/** What the import produced, in a comparable form: per user, clients with their boats, sorted. */
export async function snapshotClients(db) {
  const clients = await rows(db, 'select * from public.clients');
  const boats = await rows(db, 'select * from public.client_boats');
  const out = {};
  for (const c of clients) {
    (out[c.user_id] ??= []).push({ ...blank(c, CF), boats: boats.filter((b) => b.client_id === c.id).map((b) => blank(b, BF)).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))) });
  }
  for (const u of Object.keys(out)) out[u].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  return out;
}
export function normalizeExpected(expected) {
  const out = {};
  for (const [u, list] of Object.entries(expected)) {
    out[u] = list.map((c) => ({ ...blank(c, CF), boats: c.boats.map((b) => blank(b, BF)).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))) }))
      .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  }
  return out;
}

/** The same import, in JavaScript, built on the estimator's scClientMatch / scBoatMatch / scClean. `existing`: { clients:[...], boats:[...] } in created order. */
export function planImportJs(ctx, estimates, existing = { clients: [], boats: [] }) {
  const clients = existing.clients.map((c, i) => ({ ...blank(c, CF), id: 'x' + i, user_id: c.user_id, isNew: false, boats: [] }));
  const boats = existing.boats.map((b) => ({ ...blank(b, BF), client_id: b.client_id, isNew: false }));
  const ordered = [...estimates].sort((x, y) => x.user_id.localeCompare(y.user_id)
    || String(y.updated_at ?? '').localeCompare(String(x.updated_at ?? '')) || y.id.localeCompare(x.id));
  let n = 0;
  for (const e of ordered) {
    const d = e.estimate_data || {};
    const cd = ctx.scPick({ company: d.clientCompany, first_name: e.customer_first, last_name: e.customer_last, phone: e.customer_phone, email: e.customer_email }, CF);
    if (!ctx.scHasDetail(cd, CF)) continue;
    let c = clients.find((x) => x.user_id === e.user_id && ctx.scClientMatch(x, cd));
    if (!c) { c = { ...cd, id: 'n' + n++, user_id: e.user_id, isNew: true }; clients.push(c); }
    const bd = ctx.scPick({ name: e.boat_name, make: e.boat_make, model: e.boat_model, number: d.boatNumber, year: d.boatYear, hin: e.hin }, BF);
    if (!ctx.scHasDetail(bd, BF)) continue;
    if (!boats.find((x) => x.client_id === c.id && ctx.scBoatMatch(x, bd))) boats.push({ ...bd, client_id: c.id, isNew: true });
  }
  const out = {};
  for (const c of clients.filter((x) => x.isNew)) {
    (out[c.user_id] ??= []).push({ ...blank(c, CF), boats: boats.filter((b) => b.isNew && b.client_id === c.id).map((b) => blank(b, BF)).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))) });
  }
  for (const u of Object.keys(out)) out[u].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  return { out, newBoatsOnExisting: boats.filter((b) => b.isNew && clients.find((c) => c.id === b.client_id && !c.isNew)).length };
}
