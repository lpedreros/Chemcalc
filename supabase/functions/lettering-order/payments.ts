/* ============================================================
   lettering-order/payments.ts: paying for a lettering order, for the `lettering-order` Edge Function.

   Anyone:
     { action: 'pay_info', token }   what the pay page shows for an order: never a name, email, phone or address
     { action: 'pay', token }        the Stripe payment page for what is due now
     { action: 'paid', session }     reads a session from Stripe and, when Stripe says it is paid, marks the payment
   The owner only:
     { action: 'price', order, price, shipping }   the final price before tax, in dollars
     { action: 'link', order, part }               part 'half', 'all' or 'rest': emails the customer the pay link
     { action: 'record', order, amount, how }      a payment made another way, before tax
     { action: 'check', order }                    reads the order's payments from Stripe again

   A payment counts only when Stripe itself, asked with the shop's key, says it is paid, for the order and the amounts
   saved here. Orders from testing.chemcalc.co use the Stripe test key, all others the live key, and a key with the
   wrong beginning opens nothing. An order has at most one open Stripe session.

   Logs carry an order number, a status or a code: never a key, token, address or name. The database, email and Trello
   functions are passed in by handler.ts.
   ============================================================ */

import type { Deps } from './handler.ts';

// eslint-disable-next-line
type Any = any;

export interface Kit {
  fail: (status: number, message: string) => Error;
  rest: (d: Deps, path: string, init?: RequestInit) => Promise<Any>;
  rpc: (d: Deps, fn: string, args: Record<string, unknown>) => Promise<Any>;
  loadOrder: (d: Deps, id: string) => Promise<Any>;
  save: (d: Deps, order: Any, columns: Record<string, unknown>) => Promise<void>;
  sendEmail: (d: Deps, key: string, message: Record<string, unknown>) => Promise<{ state: string; error?: string }>;
  trello: (d: Deps) => Promise<Any>;
  accept: (d: Deps, order: Any) => Promise<void>;
  comments: (d: Deps, t: Any, order: Any) => Promise<void>;
  process: (d: Deps, id: string, fresh?: boolean) => Promise<void>;
  nowMs: (d: Deps) => number;
  greeting: (name: string) => string;
  floridaTime: (value: string | number) => string;
  plain: (text: string) => string;
  shopTo: string;
  shopFrom: string;
  customerFrom: string;
}

export const STRIPE_VERSION = '2026-06-24.dahlia';
export const REFUND_LINE = 'Full refund until we cut your vinyl. After that, no refunds unless the mistake is ours.';
export const MEASURE_WAIT_MS = 10000;
export const CHECKED_AT_ONCE = 20;
const STRIPE_API = 'https://api.stripe.com/v1';
// Stripe's tax code for goods. Shipping and handling takes it too: every shipped order carries that charge, which makes it
// taxable along with the goods.
const TAX_GOODS = 'txcd_99999999';
const TEST_ORIGIN = 'https://testing.chemcalc.co';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const SESSION_RE = /^cs_[A-Za-z0-9_]{8,250}$/;
const COUNTED = ['paid', 'part refunded'];
const PART_WORDS: Record<string, string> = { deposit: 'half down', full: 'in full', balance: 'the rest', other: 'a payment' };
const HOW_WORDS: Record<string, string> = { stripe: 'by card', cash: 'in cash', check: 'by check', zelle: 'by Zelle', venmo: 'by Venmo', cashapp: 'by Cash App', paypal: 'by PayPal', other: 'another way' };
const NOT_SET_UP = 'Payment is not set up yet. Please try again later.';
const BEING_CHECKED = 'A payment for this order is being checked. You do not need to pay again. We will email you.';

/* ---------- amounts, in cents ---------- */

export const usd = (cents: number) => '$' + (Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sum = (list: Any[], of: (x: Any) => number) => list.reduce((s, x) => s + of(x), 0);
export const totalOf = (order: Any) => Number(order.price_cents) + Number(order.ship_cents ?? 0);
export const countedPaid = (payments: Any[]) => sum(payments.filter((p) => COUNTED.includes(p.state)), (p) => Number(p.amount) + Number(p.shipping));
const blocked = (payments: Any[]) => payments.some((p) => p.state === 'check');
export const modeOf = (order: Any) => (order.origin === TEST_ORIGIN ? 'test' : 'live');

export interface Due { part: string; amount: number; shipping: number }

// What can be paid now: the part asked for by email, or all of it for an order that waits for its first payment. Half
// down is half of the price, rounded up to the cent; after any payment the rest is what is left.
export function dueOf(order: Any, payments: Any[]): Due | null {
  if (order.cancelled_at || order.price_cents === null || order.price_cents === undefined) return null;
  const total = totalOf(order), paid = countedPaid(payments), left = total - paid;
  const part = order.due_part ?? (order.waiting ? 'full' : null);
  if (!part || left <= 0) return null;
  if (part === 'deposit') return paid ? null : { part, amount: Math.ceil(total / 2), shipping: 0 };
  if (paid) return { part: 'balance', amount: left, shipping: 0 };
  return { part: 'full', amount: Number(order.price_cents), shipping: Number(order.ship_cents ?? 0) };
}

/* ---------- the page's figures against the measured designs ---------- */

// A size shown against the same size measured: half a percent plus 0.01 in apart is the same.
const near = (R: Any, shown: number, measured: number) => Math.abs(shown - measured) <= measured * R.SIZE_PLAY + 0.01;
const sides = (size: unknown) => String(size).replace(' in', '').split(' x ').map(Number);
const hundredths = (n: number) => String(Math.round(n * 100) / 100);

// What the measured designs do not give of the prices, shipping and sizes the page showed: one line for each such piece.
export function lookAt(R: Any, pieces: Any[], sizes: Any[]): string[] {
  const lines: string[] = [];
  pieces.forEach((p: Any, i: number) => {
    const design = R.readDesign(p.design), size = sizes[i], said: string[] = [];
    if (!R.pricedAs(design, size, { price: p.price, ship: p.ship })) {
      const give = R.priceOf(design, size);
      if (give.ship !== p.ship) said.push(`the page showed ${p.ship} shipping, the price list gives ${give.ship}`);
      if (give.price !== p.price || !said.length) said.unshift(`the page showed ${p.price}, the price list gives ${give.price}`);
    }
    const [w, h] = sides(p.size);
    if (!near(R, w, size.width) || !near(R, h, size.height)) said.push(`the page showed ${p.size}, the font file gives ${hundredths(size.width)} x ${hundredths(size.height)} in`);
    if (!near(R, parseFloat(p.capitals), size.cap)) said.push(`the page showed ${p.capitals} capital letters, the font file gives ${hundredths(size.cap)} in`);
    if (said.length) lines.push(`Piece ${i + 1}: ${said.join('; ')}.`);
  });
  return lines;
}

// A line for a piece whose file, at the size lettering-file says it is ("26.62 x 13.55"), is not the size of the order.
export function fileLook(R: Any, size: string, piece: number, said: string | null): string | null {
  const made = /^(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?)$/.exec(said ?? '');
  if (!made) return null;
  const [w, h] = sides(size);
  return near(R, w, Number(made[1])) && near(R, h, Number(made[2])) ? null : `Piece ${piece}: the file is ${made[1]} x ${made[2]} in, the order says ${size}.`;
}

// The line that takes the place of an order's totals once the price to pay is not the total it was made with.
export function finalPrice(order: Any): string | null {
  if (order.price_cents === null || order.price_cents === undefined) return null;
  const own = /^\$(\d{1,3}(?:,\d{3})*) before tax$/.exec(String(order.totals?.total ?? ''));
  return own && Number(own[1].replace(/,/g, '')) * 100 === totalOf(order) ? null : `Final price: ${usd(totalOf(order))} before tax`;
}

/* ---------- words for the emails and the card ---------- */

export function shipLines(to: Any): string[] {
  if (!to) return [];
  return [to.name, to.line1, to.line2, `${to.city ?? ''}, ${to.state ?? ''} ${to.postal_code ?? ''}`].map((x) => String(x ?? '').trim()).filter((x) => x && x !== ',');
}

// The money of an order's payments that stand: what was charged, the tax in it, and whether any of it was a test.
export function paidOf(order: Any): { total: number; tax: number; test: boolean } | null {
  const paid = (order.payments ?? []).filter((p: Any) => COUNTED.includes(p.state));
  return paid.length ? { total: sum(paid, (p) => Number(p.total)), tax: sum(paid, (p) => Number(p.tax)), test: paid.some((p: Any) => p.mode === 'test') } : null;
}

// The card's comments about payments and refunds, keyed by how each begins.
export function payComments(payments: Any[], floridaTime: (v: string) => string): Array<{ key: string; text: string }> {
  const out: Array<{ key: string; text: string }> = [];
  for (const p of payments) {
    if (!['paid', 'part refunded', 'refunded', 'check'].includes(p.state)) continue;
    const id = String(p.id).slice(0, 8), key = `${p.mode === 'test' ? 'TEST PAYMENT' : 'Payment'} ${id}:`;
    const text = p.problem ? `${usd(p.total)} arrived and needs a look: ${p.problem}.`
      : `${usd(p.total)} paid ${HOW_WORDS[p.how] ?? ''}, ${floridaTime(p.paid_at)}.${Number(p.tax) ? ` Tax ${usd(p.tax)} included.` : ''}`;
    out.push({ key, text: `${key} ${text}` });
    if (Number(p.refunded) > 0) {
      const back = `Refund ${id} ${usd(p.refunded)}:`;
      out.push({ key: back, text: `${back} Stripe shows ${usd(p.refunded)} of this payment refunded.` });
    }
  }
  return out;
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const paragraphs = (blocks: string[]) => `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#2c3e50;">${blocks.map((b) => `<p style="margin:0 0 14px 0;">${b}</p>`).join('')}</div>`;
const linked = (s: string) => (/^https?:\/\/\S+$/.test(s) ? `<a href="${esc(s)}" style="color:#3498db;">${esc(s)}</a>` : esc(s));

/* ---------- Stripe ---------- */

export class StripeTrouble extends Error {
  status: number;
  constructor(status: number) { super('Stripe'); this.status = status; }
}

function keyFor(d: Deps, mode: string): string | null {
  const key = mode === 'test' ? d.env.STRIPE_TEST_SECRET_KEY : d.env.STRIPE_SECRET_KEY;
  return key && (mode === 'test' ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/).test(key) ? key : null;
}

async function stripe(d: Deps, mode: string, method: string, path: string, form?: URLSearchParams, idempotency?: string): Promise<Any> {
  const key = keyFor(d, mode);
  if (!key) {
    console.error('lettering-order: there is no usable Stripe key for', mode, 'payments');
    throw new StripeTrouble(0);
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, 'Stripe-Version': STRIPE_VERSION };
  if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  if (idempotency) headers['Idempotency-Key'] = idempotency;
  let res: Response;
  try {
    res = await d.fetch(STRIPE_API + path, { method, headers, body: form?.toString(), signal: AbortSignal.timeout(12000) });
  } catch (e) {
    console.error('lettering-order: Stripe did not answer:', (e as Error).name);
    throw new StripeTrouble(0);
  }
  const data = await res.json().catch(() => null) as Any;
  if (!res.ok || !data) {
    console.error('lettering-order: Stripe status', res.status, String(data?.error?.code ?? data?.error?.type ?? ''));
    throw new StripeTrouble(res.status);
  }
  return data;
}

// The lines of a payment: each piece of a shipped order paid in full, else one line that says which part it is.
function linesOf(R: Any, order: Any, row: Any): Array<{ name: string; amount: number }> {
  const n = `L-${order.number}`;
  if (order.fulfill === 'ship' && row.part === 'full') {
    const lines = order.pieces.map((p: Any, i: number) => {
      const design = R.readDesign(p.design);
      const text = String(design.text).replace(/\s+/g, ' ').trim();
      const name = `${design.type.label}: ${text}, ${p.size}${design.type.id === 'reg' ? ', both sides' : ''}${design.qty > 1 ? `, ${design.qty} sets` : ''}`;
      const amount = Math.round(Number(String(p.price).replace(/[$,]/g, '')) * 100) - (i ? R.PRICE.setSaving * 100 : 0);
      return { name: Array.from(name).slice(0, 200).join(''), amount };
    });
    if (lines.every((l: Any) => l.amount > 0) && sum(lines, (l) => l.amount) === Number(row.amount)) return lines;
  }
  const which = row.part === 'deposit' ? `, half down (half of ${usd(totalOf(order))})` : row.part === 'balance' ? ', the rest' : '';
  return [{ name: `Lettering ${n}${which}`, amount: Number(row.amount) }];
}

function sessionForm(R: Any, order: Any, row: Any, customer: string | null): URLSearchParams {
  const form = new URLSearchParams();
  const set = (key: string, value: unknown) => form.append(key, String(value));
  const about = { kind: 'lettering', order_id: order.id, payment_id: row.id };
  set('mode', 'payment');
  set('payment_method_types[0]', 'card');
  linesOf(R, order, row).forEach((line, i) => {
    const at = `line_items[${i}]`;
    set(`${at}[quantity]`, 1);
    set(`${at}[price_data][currency]`, 'usd');
    set(`${at}[price_data][unit_amount]`, line.amount);
    set(`${at}[price_data][tax_behavior]`, 'exclusive');
    set(`${at}[price_data][product_data][name]`, line.name);
    set(`${at}[price_data][product_data][tax_code]`, TAX_GOODS);
  });
  set('automatic_tax[enabled]', 'true');
  if (customer) set('customer', customer);
  else {
    set('customer_email', order.email);
    set('shipping_address_collection[allowed_countries][0]', 'US');
    if (Number(row.shipping)) {
      const at = 'shipping_options[0][shipping_rate_data]';
      set(`${at}[type]`, 'fixed_amount');
      set(`${at}[display_name]`, 'Shipping and handling');
      set(`${at}[fixed_amount][amount]`, row.shipping);
      set(`${at}[fixed_amount][currency]`, 'usd');
      set(`${at}[tax_behavior]`, 'exclusive');
      set(`${at}[tax_code]`, TAX_GOODS);
    }
  }
  for (const [key, value] of Object.entries(about)) {
    set(`metadata[${key}]`, value);
    set(`payment_intent_data[metadata][${key}]`, value);
  }
  set('payment_intent_data[description]', `Lettering order L-${order.number}`);
  set('payment_intent_data[receipt_email]', order.email);
  set('custom_text[submit][message]', REFUND_LINE);
  set('success_url', `${order.origin}/lettering-pay.html?paid={CHECKOUT_SESSION_ID}`);
  set('cancel_url', `${order.origin}/lettering-pay.html#t=${order.pay_token}`);
  return form;
}

const idOf = (x: Any): string | null => (typeof x === 'string' ? x : typeof x?.id === 'string' ? x.id : null);

/* ---------- the actions ---------- */

export function payments(k: Kit) {
  const quietly = (work: Promise<unknown>) => work.catch((e) => console.error('lettering-order: payment step failed:', (e as Error).name));
  const paymentsOf = async (d: Deps, orderId: string): Promise<Any[]> => (await k.rest(d, `lettering_payments?order_id=eq.${orderId}&select=*&order=created_at.asc`)) ?? [];
  const patch = (d: Deps, query: string, columns: Record<string, unknown>) => k.rest(d, `lettering_payments?${query}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(columns) });
  const closeRow = (d: Deps, id: string) => patch(d, `id=eq.${id}&state=eq.open`, { state: 'expired' });

  // The order with its payments, for the emails and the card. Orders that never met a payment are left as they are.
  async function withPayments(d: Deps, order: Any): Promise<Any> {
    if (order.checked_at || order.pay_token) order.payments = await paymentsOf(d, order.id);
    return order;
  }

  /* ----- marking a payment ----- */

  // What a paid session says, against what was saved: marks the payment paid, or 'check' when anything differs.
  async function settle(d: Deps, row: Any, session: Any): Promise<void> {
    if (session.status !== 'complete' || session.payment_status !== 'paid') return;
    const differs: string[] = [];
    if (session.currency !== 'usd') differs.push(`the currency is ${String(session.currency)}`);
    if (session.metadata?.order_id !== row.order_id || session.metadata?.payment_id !== row.id) differs.push('it names another order or payment');
    if (session.amount_subtotal !== Number(row.amount)) differs.push(`the amount is ${usd(session.amount_subtotal)} and not ${usd(row.amount)}`);
    const shipping = session.shipping_cost?.amount_subtotal ?? 0;
    if (shipping !== Number(row.shipping)) differs.push(`the shipping is ${usd(shipping)} and not ${usd(row.shipping)}`);
    if (session.livemode !== undefined && session.livemode !== (row.mode === 'live')) differs.push('test and live are mixed');
    // the tax is what the total holds above the amount and the shipping; Stripe's figure for it counts the tax on shipping
    const total = Number(session.amount_total ?? 0), tax = total - Number(row.amount) - Number(row.shipping);
    if (tax < 0 || tax !== Number(session.total_details?.amount_tax ?? 0)) differs.push(`the total is ${usd(total)}`);
    const to = session.collected_information?.shipping_details ?? session.shipping_details;
    const facts = {
      problem: differs.length ? differs.join(', ') : null, tax: Math.max(0, tax), total, payment_intent: idOf(session.payment_intent),
      ship_to: to?.address ? { name: to.name ?? '', line1: to.address.line1 ?? '', line2: to.address.line2 ?? '', city: to.address.city ?? '', state: to.address.state ?? '', postal_code: to.address.postal_code ?? '' } : null,
    };
    const marked = await k.rpc(d, 'lettering_mark_paid', { p_payment: row.id, p_facts: facts });
    if (marked?.result === 'first' || marked?.result === 'check') d.background(quietly(after(d, row.order_id, marked)));
  }

  // What follows the one call that marked a payment.
  async function after(d: Deps, orderId: string, marked: Any): Promise<void> {
    if (marked.starts) await k.process(d, orderId, true);
    await followUp(d, orderId);
  }

  // Brings the order, its card and the shop up to date with its payments. Safe to run again.
  async function followUp(d: Deps, orderId: string): Promise<void> {
    const order = await k.loadOrder(d, orderId);
    const all = await paymentsOf(d, orderId);
    let t: Any = null;
    try {
      t = await k.trello(d);
    } catch (e) {
      console.error('lettering-order: the board was not reached:', (e as Error).name);
    }
    if (order) {
      order.payments = all;
      if (order.kind === 'request' && !order.accepted_at && !order.cancelled_at && countedPaid(all) > 0) {
        await k.accept(d, order);
        if (t) await quietly(move(d, t, order, t.settings.list_order));
      }
      if (t && order.card_id && order.card_state !== 'missing' && order.card_state !== 'closed') {
        await quietly(cardLines(t, order));
        await quietly(k.comments(d, t, order));
      }
    }
    for (const p of all) {
      if (p.told_at || !['paid', 'part refunded', 'refunded', 'check'].includes(p.state)) continue;
      const sent = await k.sendEmail(d, `lettering-paid-${p.id}-${p.problem ? 'check' : 'paid'}`, noticeEmail(order, p, all));
      if (sent.state === 'sent') await patch(d, `id=eq.${p.id}`, { told_at: new Date(k.nowMs(d)).toISOString() });
    }
  }

  async function move(d: Deps, t: Any, order: Any, list: string | null): Promise<void> {
    if (!list || !order.card_id || order.card_state === 'missing') return;
    await t.call('PUT', `/cards/${order.card_id}`, { idList: list });
    await k.save(d, order, { card_list: list });
  }

  // A card made before they were known gets the ship-to address on its Location line and the final price on its total
  // line, and nothing else of it changes.
  async function cardLines(t: Any, order: Any): Promise<void> {
    const where = order.fulfill === 'ship' && order.ship_to ? shipLines(order.ship_to).map(k.plain).join(', ') : '';
    const final = finalPrice(order);
    if (!where && !final) return;
    const card = await t.call('GET', `/cards/${order.card_id}`, { fields: 'desc' });
    const desc = String(card?.desc ?? '');
    let next = where ? desc.replace(/^Location:[ \t]*(?:ZIP \d{5})?[ \t]*$/m, () => `Location: ${where}`) : desc;
    if (final) {
      const lines = next.split('\n');
      const at = lines.findIndex((l) => l === `Total: ${order.totals?.total}` || /^Final price: \$[\d,.]+ before tax$/.test(l));
      if (at >= 0) { lines[at] = final; next = lines.join('\n'); }
    }
    if (next !== desc) await t.call('PUT', `/cards/${order.card_id}`, {}, new URLSearchParams({ desc: next }));
  }

  // The short email to the shop about one payment.
  function noticeEmail(order: Any, p: Any, all: Any[]): Record<string, unknown> {
    const test = p.mode === 'test' ? 'TEST PAYMENT ' : '', n = order ? `L-${order.number}` : 'Lettering';
    const subject = p.problem ? `${test}${n} payment to check: ${usd(p.total)}` : `${test}${n} paid: ${PART_WORDS[p.part]}, ${usd(p.total)}`;
    const lines = [
      order ? `${order.name}, ${order.email}` : `An order that is not there any more (${String(p.order_id).slice(0, 8)})`,
      `${usd(p.total)} ${HOW_WORDS[p.how]}: ${usd(Number(p.amount) + Number(p.shipping))} before tax, tax ${usd(p.tax)}.`,
    ];
    if (p.problem) {
      lines.push(`It does not fit the order: ${p.problem}. Nothing else was done with it.`, 'If it should not stand, refund it in Stripe.');
      if (p.payment_intent && p.mode === 'live') lines.push(`https://dashboard.stripe.com/payments/${p.payment_intent}`);
    } else if (order && order.price_cents !== null) {
      const upTo = all.filter((x) => x.paid_at && x.paid_at <= p.paid_at);
      const left = totalOf(order) - countedPaid(upTo);
      lines.push(left > 0 ? `Left to pay: ${usd(left)} before tax.` : 'Nothing is left to pay.');
    }
    if (order?.ship_to) lines.push('Ship to: ' + shipLines(order.ship_to).join(', '));
    if (order?.card_url) lines.push(order.card_url);
    return { from: k.shopFrom, to: [k.shopTo], ...(order ? { reply_to: order.email } : {}), subject, text: lines.join('\n\n'), html: paragraphs(lines.map(linked)) };
  }

  /* ----- the Stripe session of an order ----- */

  const fits = (row: Any, due: Due) => row.part === due.part && Number(row.amount) === due.amount && Number(row.shipping) === due.shipping;

  async function createSession(d: Deps, order: Any, row: Any): Promise<string> {
    try {
      let customer: string | null = null;
      if (order.fulfill === 'install') {
        // the boat's ZIP code is where the job is taxed
        const who = new URLSearchParams({ email: order.email, 'shipping[name]': order.name, 'shipping[address][country]': 'US', 'shipping[address][postal_code]': order.zip });
        customer = (await stripe(d, row.mode, 'POST', '/customers', who, `lettering-customer-${row.id}`)).id;
      }
      const session = await stripe(d, row.mode, 'POST', '/checkout/sessions', sessionForm(d.rules, order, row, customer), `lettering-session-${row.id}`);
      if (!session.id || !session.url) throw new StripeTrouble(502);
      await patch(d, `id=eq.${row.id}`, { session_id: session.id });
      return session.url;
    } catch (e) {
      // an answer from Stripe uses up the idempotency key, so the next try is a new payment; with no answer it is the same one
      if (e instanceof StripeTrouble && e.status >= 400 && e.status !== 409) await closeRow(d, row.id);
      throw e;
    }
  }

  // Ends an open session so that it cannot be paid. One that turns out to be paid is marked instead.
  async function closeSession(d: Deps, row: Any, session: Any): Promise<void> {
    if (session.status === 'open') {
      try {
        await stripe(d, row.mode, 'POST', `/checkout/sessions/${encodeURIComponent(row.session_id)}/expire`, new URLSearchParams());
      } catch (e) {
        const now = await stripe(d, row.mode, 'GET', `/checkout/sessions/${encodeURIComponent(row.session_id)}`);
        if (now.status === 'open') throw e;
        session = now;
      }
    }
    if (session.payment_status === 'paid') await settle(d, row, session);
    else await closeRow(d, row.id);
  }

  async function expireOpen(d: Deps, orderId: string): Promise<void> {
    const open = (await paymentsOf(d, orderId)).find((p) => p.state === 'open');
    if (!open) return;
    if (!open.session_id) { await closeRow(d, open.id); return; }
    await closeSession(d, open, await stripe(d, open.mode, 'GET', `/checkout/sessions/${encodeURIComponent(open.session_id)}`));
  }

  async function insert(d: Deps, row: Record<string, unknown>): Promise<Any> {
    try {
      const made = await k.rest(d, 'lettering_payments', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) });
      return made[0];
    } catch (e) {
      // the database holds one open payment for an order: another request has just opened it
      if ((await paymentsOf(d, String(row.order_id))).some((p) => p.state === 'open')) return null;
      throw e;
    }
  }

  // The payment page for what is due now: the open one while it still fits, else a new one.
  async function openSession(d: Deps, orderId: string): Promise<{ url?: string; nothing?: boolean }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const order = await k.loadOrder(d, orderId);
      if (!order) throw k.fail(404, 'That order is not there any more.');
      if (order.cancelled_at) throw k.fail(409, 'This order was cancelled.');
      const all = await paymentsOf(d, orderId);
      const open = all.find((p) => p.state === 'open');
      const due = blocked(all) ? null : dueOf(order, all);
      if (open?.session_id) {
        const session = await stripe(d, open.mode, 'GET', `/checkout/sessions/${encodeURIComponent(open.session_id)}`);
        if (session.payment_status === 'paid') { await settle(d, open, session); return { nothing: true }; }
        if (session.status === 'open' && session.url && due && fits(open, due)) return { url: session.url };
        await closeSession(d, open, session);
        continue;
      }
      if (open) {
        if (open.how === 'stripe' && due && fits(open, due)) return { url: await createSession(d, order, open) };
        await closeRow(d, open.id);
        continue;
      }
      if (blocked(all)) throw k.fail(409, BEING_CHECKED);
      if (!due) return { nothing: true };
      const mode = modeOf(order);
      if (!keyFor(d, mode)) {
        console.error('lettering-order: there is no usable Stripe key for', mode, 'payments');
        throw k.fail(503, NOT_SET_UP);
      }
      const row = await insert(d, { order_id: orderId, part: due.part, how: 'stripe', mode, amount: due.amount, shipping: due.shipping, state: 'open' });
      if (row) return { url: await createSession(d, order, row) };
    }
    throw k.fail(503, 'The payment page is still opening. Try again.');
  }

  /* ----- a new shipped order ----- */

  // Measures the designs of a shipped order whose tick was sent. When the price rules give the page's prices, shipping and
  // sizes, sets what the saved order holds until it is paid. Otherwise, or when nothing can be measured, the order stays
  // an ordinary one and its totals say why, for the shop.
  async function price(d: Deps, order: Any): Promise<void> {
    order.checked_at = new Date(k.nowMs(d)).toISOString();
    let look: string[];
    try {
      const key = d.env.SUPABASE_SERVICE_ROLE_KEY;
      const res = await d.fetch(`${d.env.SUPABASE_URL}/functions/v1/lettering-file`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ measure: order.pieces.map((p: Any) => p.design) }),
        signal: AbortSignal.timeout(MEASURE_WAIT_MS),
      });
      const sizes = res.ok ? ((await res.json()) as Any).sizes : null;
      if (!Array.isArray(sizes) || sizes.length !== order.pieces.length) throw new Error(`status ${res.status}`);
      look = lookAt(d.rules, order.pieces, sizes);
    } catch (e) {
      console.error('lettering-order: the designs were not measured:', (e as Error).name);
      look = ['Prices not checked: the designs could not be measured.'];
    }
    if (look.length) {
      order.totals = { ...order.totals, look };
      return;
    }
    const each = sum(order.pieces, (p) => Math.round(Number(String(p.price).replace(/[$,]/g, '')) * 100));
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    Object.assign(order, {
      waiting: true, pay_token: token(bytes),
      price_cents: each - order.totals.saving * 100, ship_cents: order.totals.shipping * 100,
    });
  }

  const token = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // The answer to the order request of a shipped order whose tick was sent, by what is saved of it.
  async function answer(d: Deps, saved: Any, id: string): Promise<Record<string, unknown>> {
    const base = { number: saved.number, kind: saved.kind };
    const order = await k.loadOrder(d, id);
    if (!order) return base;
    if (!order.waiting) return countedPaid(await paymentsOf(d, id)) ? { ...base, paid: true } : base;
    try {
      const opened = await openSession(d, id);
      return opened.url ? { ...base, pay: opened.url } : { ...base, paid: true };
    } catch (e) {
      console.error('lettering-order: no payment page for L-' + saved.number + ':', (e as Error).name);
      return { ...base, pay: null, token: order.pay_token };
    }
  }

  /* ----- what anyone may ask ----- */

  async function byToken(d: Deps, value: unknown): Promise<Any> {
    const rows = typeof value === 'string' && TOKEN_RE.test(value) ? await k.rest(d, `lettering_orders?pay_token=eq.${value}&select=*`) : [];
    if (!rows?.length) throw k.fail(404, 'This payment link is not one of ours.');
    return rows[0];
  }

  async function info(d: Deps, order: Any): Promise<Record<string, unknown>> {
    const all = await paymentsOf(d, order.id);
    const checking = blocked(all), paid = countedPaid(all), priced = order.price_cents !== null;
    const due = checking ? null : dueOf(order, all);
    return {
      number: order.number, test: modeOf(order) === 'test', cancelled: !!order.cancelled_at, checking, fulfill: order.fulfill, waiting: !!order.waiting,
      pieces: order.pieces.map((p: Any) => {
        const design = d.rules.readDesign(p.design);
        return { type: design.type.label, text: design.text, size: p.size, price: p.price };
      }),
      price: priced ? usd(order.price_cents) : null,
      shipping: priced && order.fulfill === 'ship' ? usd(order.ship_cents ?? 0) : null,
      paid: paid ? usd(paid) : null,
      left: priced ? usd(Math.max(0, totalOf(order) - paid)) : null,
      due: due ? { part: due.part, now: usd(due.amount + due.shipping) } : null,
    };
  }

  async function paid(d: Deps, value: unknown): Promise<Record<string, unknown>> {
    const rows = typeof value === 'string' && SESSION_RE.test(value) ? await k.rest(d, `lettering_payments?session_id=eq.${value}&select=*`) : [];
    let row = rows?.[0];
    if (!row) throw k.fail(404, 'There is no such payment.');
    if (row.state === 'open' || row.state === 'expired') {
      await settle(d, row, await stripe(d, row.mode, 'GET', `/checkout/sessions/${encodeURIComponent(row.session_id)}`));
      row = (await k.rest(d, `lettering_payments?id=eq.${row.id}&select=*`))[0];
    }
    const order = await k.loadOrder(d, row.order_id);
    return {
      number: order?.number ?? null, fulfill: order?.fulfill ?? null, test: row.mode === 'test', part: row.part,
      paid: ['paid', 'part refunded', 'refunded'].includes(row.state), checking: row.state === 'check',
      amount: usd(Number(row.amount) + Number(row.shipping)), tax: usd(row.tax), total: usd(row.total),
    };
  }

  async function publicAction(d: Deps, body: Any): Promise<Record<string, unknown>> {
    try {
      if (body.action === 'paid') return await paid(d, body.session);
      const order = await byToken(d, body.token);
      if (body.action === 'pay_info') return await info(d, order);
      const opened = await openSession(d, order.id);
      return opened.url ? { pay: opened.url } : { nothing: true };
    } catch (e) {
      if (e instanceof StripeTrouble) throw k.fail(502, 'Stripe did not answer. Please try again in a minute.');
      throw e;
    }
  }

  /* ----- what the owner may do ----- */

  // Dollars with at most two decimals, as cents, or null.
  const cents = (value: unknown, most: number) => (typeof value === 'number' && value >= 0 && value <= most && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? Math.round(value * 100) : null);

  async function setPrice(d: Deps, order: Any, body: Any): Promise<Record<string, unknown>> {
    const amount = cents(body.price, 100000), shipping = cents(body.shipping ?? 0, 1000);
    if (!amount || shipping === null || (order.fulfill !== 'ship' && shipping)) throw k.fail(400, 'Invalid request');
    if (order.cancelled_at) throw k.fail(409, 'This order is cancelled.');
    if (amount === order.price_cents && shipping === Number(order.ship_cents ?? 0)) return { ok: true };
    const less = async () => amount + shipping < countedPaid(await paymentsOf(d, order.id));
    if (await less()) throw k.fail(409, 'That is less than what was already paid.');
    await expireOpen(d, order.id);
    if (await less()) throw k.fail(409, 'That is less than what was already paid.');
    await k.save(d, order, { price_cents: amount, ship_cents: shipping, due_part: null, linked_at: null });
    return { ok: true };
  }

  async function sendLink(d: Deps, order: Any, body: Any): Promise<Record<string, unknown>> {
    const part = ({ half: 'deposit', all: 'full', rest: 'balance' } as Record<string, string>)[body.part];
    if (!part) throw k.fail(400, 'Invalid request');
    if (order.cancelled_at) throw k.fail(409, 'This order is cancelled.');
    if (order.price_cents === null) throw k.fail(409, 'Set the final price first.');
    const all = await paymentsOf(d, order.id), paidNow = countedPaid(all), total = totalOf(order);
    if (blocked(all)) throw k.fail(409, 'A payment on this order needs a look before another link goes out.');
    if (total - paidNow <= 0) throw k.fail(409, 'Nothing is left to pay.');
    if (part === 'deposit' && (order.fulfill !== 'install' || total <= d.rules.PRICE.halfDownOver * 100 || paidNow)) {
      throw k.fail(409, `Half down is for installed jobs over $${d.rules.PRICE.halfDownOver} with nothing paid yet.`);
    }
    if (part === 'full' && paidNow) throw k.fail(409, 'Part of it is paid already. Send the rest.');
    if (part === 'balance' && !paidNow) throw k.fail(409, 'Nothing is paid yet.');
    await k.save(d, order, { due_part: part, pay_token: order.pay_token ?? token(crypto.getRandomValues(new Uint8Array(32))) });
    const due = dueOf(order, all) as Due, count = Number(order.link_count ?? 0) + 1;
    const sent = await k.sendEmail(d, `lettering-link-${order.id}-${count}-${due.part}-${due.amount + due.shipping}`, linkEmail(order, due));
    if (sent.state === 'sending') return { ok: false, error: `The link may not have gone out (${sent.error}). Send it again.` };
    if (sent.state !== 'sent') return { ok: false, error: `The link was not emailed: ${sent.error ?? 'unknown'}.` };
    await k.save(d, order, { linked_at: new Date(k.nowMs(d)).toISOString(), link_count: count });
    if (order.kind === 'request' && !order.accepted_at) {
      try {
        const t = await k.trello(d);
        if (t) await move(d, t, order, t.settings.list_sent ?? null);
      } catch (e) {
        return { ok: true, error: `The link was sent, but the card was not moved: ${(e as Error).message}.` };
      }
    }
    return { ok: true };
  }

  function linkEmail(order: Any, due: Due): Record<string, unknown> {
    const n = `L-${order.number}`, url = `${order.origin}/lettering-pay.html#t=${order.pay_token}`;
    const what = due.part === 'deposit'
      ? `Your lettering job is ready to book. The price is ${usd(totalOf(order))} before tax. Half down books it: ${usd(due.amount)} plus tax. You can pay here:`
      : due.part === 'balance' ? `Your lettering is done. The rest of the price is ${usd(due.amount)} plus tax. You can pay here:`
        : `The price is ${usd(due.amount + due.shipping)} plus tax.${due.shipping ? ' That includes shipping and handling.' : ''} You can pay here:`;
    const body = [
      k.greeting(order.name), what, url, ...(due.part === 'deposit' ? ["The rest is due when it's installed."] : []),
      REFUND_LINE, 'If you see something wrong, reply to this email.', 'Thank you for your time.',
    ];
    const sign = ['Leo', 'Think & Engage, LLC', 'https://chemcalc.co'];
    return {
      from: k.customerFrom, to: [order.email], reply_to: k.shopTo, subject: `Payment for your lettering, ${n}`,
      text: [...body, sign.join('\n')].join('\n\n'),
      html: paragraphs([...body.map(linked), sign.map(linked).join('<br>')]),
    };
  }

  async function record(d: Deps, order: Any, body: Any): Promise<Record<string, unknown>> {
    const amount = cents(body.amount, 100000);
    if (!amount || !(body.how in HOW_WORDS) || body.how === 'stripe') throw k.fail(400, 'Invalid request');
    if (order.cancelled_at) throw k.fail(409, 'This order is cancelled.');
    if (order.price_cents === null) throw k.fail(409, 'Set the final price first.');
    await expireOpen(d, order.id);
    const paidNow = countedPaid(await paymentsOf(d, order.id)), total = totalOf(order), left = total - paidNow;
    if (amount > left) throw k.fail(409, 'That is more than what is left to pay.');
    const part = amount === left ? (paidNow ? 'balance' : 'full')
      : !paidNow && order.fulfill === 'install' && amount === Math.ceil(total / 2) ? 'deposit' : 'other';
    const row = await insert(d, { order_id: order.id, part, how: body.how, mode: modeOf(order), amount, total: amount, state: 'open' });
    if (!row) throw k.fail(409, 'A payment page for this order is open. Try again.');
    const marked = await k.rpc(d, 'lettering_mark_paid', { p_payment: row.id, p_facts: {} });
    await after(d, order.id, marked);
    return marked.result === 'check' ? { ok: false, error: `It was saved, but it needs a look: ${marked.problem}.` } : { ok: true };
  }

  // Asks Stripe what has been refunded of a payment. True when that changed.
  async function readRefund(d: Deps, p: Any): Promise<boolean> {
    if (p.how !== 'stripe' || !p.payment_intent) return false;
    const intent = await stripe(d, p.mode, 'GET', `/payment_intents/${encodeURIComponent(p.payment_intent)}?expand%5B%5D=latest_charge`);
    const refunded = Number(intent.latest_charge?.amount_refunded ?? 0);
    if (refunded === Number(p.refunded)) return false;
    const state = refunded > 0 && refunded >= Number(p.total) ? 'refunded' : p.state === 'check' ? 'check' : refunded > 0 ? 'part refunded' : 'paid';
    await patch(d, `id=eq.${p.id}`, { refunded, state });
    return true;
  }

  // One payment against Stripe: an open one is marked when paid or closed when its session ran out, a paid one has its
  // refunds read. True when a refund changed.
  async function reread(d: Deps, p: Any): Promise<boolean> {
    if (p.how !== 'stripe') return false;
    if (p.state !== 'open') return readRefund(d, p);
    if (!p.session_id) return false;
    const session = await stripe(d, p.mode, 'GET', `/checkout/sessions/${encodeURIComponent(p.session_id)}`);
    if (session.payment_status === 'paid') await settle(d, p, session);
    else if (session.status === 'expired') await closeRow(d, p.id);
    return false;
  }

  async function checkOrder(d: Deps, order: Any): Promise<Record<string, unknown>> {
    let changed = false;
    for (const p of await paymentsOf(d, order.id)) {
      if (!['open', 'paid', 'part refunded', 'check'].includes(p.state)) continue;
      changed = (await reread(d, p)) || changed;
    }
    if (changed) await followUp(d, order.id);
    return { ok: true };
  }

  async function ownerAction(d: Deps, order: Any, body: Any): Promise<Record<string, unknown>> {
    const run = ({ price: setPrice, link: sendLink, record, check: checkOrder } as Record<string, (d: Deps, order: Any, body: Any) => Promise<Record<string, unknown>>>)[body.action];
    if (!run) throw k.fail(400, 'Invalid request');
    try {
      return await run(d, order, body);
    } catch (e) {
      if (e instanceof StripeTrouble) throw k.fail(502, 'Stripe did not answer, so nothing was changed. Try again.');
      throw e;
    }
  }

  // Reads again, at most CHECKED_AT_ONCE: open sessions of the last three days, and paid Stripe payments of cancelled
  // orders that are not fully refunded, up to 120 days old. Then finishes what a paid payment still lacks.
  async function sync(d: Deps): Promise<void> {
    const before = (ms: number) => encodeURIComponent(new Date(k.nowMs(d) - ms).toISOString());
    const DAY = 86400000;
    const list: Any[] = (await k.rest(d, `lettering_payments?select=*&state=eq.open&how=eq.stripe&session_id=not.is.null&created_at=gt.${before(3 * DAY)}&order=created_at.asc&limit=${CHECKED_AT_ONCE}`)) ?? [];
    if (list.length < CHECKED_AT_ONCE) {
      const gone: Any[] = (await k.rest(d, 'lettering_orders?select=id&pay_token=not.is.null&cancelled_at=not.is.null&order=cancelled_at.desc&limit=100')) ?? [];
      if (gone.length) {
        list.push(...(await k.rest(d, `lettering_payments?select=*&how=eq.stripe&state=in.(paid,%22part%20refunded%22,check)&paid_at=gt.${before(120 * DAY)}&order_id=in.(${gone.map((o) => o.id).join(',')})&order=paid_at.desc&limit=${CHECKED_AT_ONCE - list.length}`)) ?? []);
      }
    }
    const changed = new Set<string>();
    await Promise.all(list.map((p) => reread(d, p).then((refund) => { if (refund) changed.add(p.order_id); })
      .catch((e) => console.error('lettering-order: a payment was not read again:', (e as Error).name))));
    // payments the shop has not been told of, two minutes after they were marked
    const untold: Any[] = (await k.rest(d, `lettering_payments?select=order_id&told_at=is.null&state=in.(paid,check)&paid_at=lt.${before(120000)}&limit=${CHECKED_AT_ONCE}`)) ?? [];
    for (const id of new Set([...changed, ...untold.map((p) => p.order_id)])) await quietly(followUp(d, id as string));
  }

  return { withPayments, price, answer, publicAction, ownerAction, expireOpen, sync };
}
