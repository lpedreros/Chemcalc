/* ============================================================
   create-checkout/index.ts — Supabase Edge Function
   Creates a Stripe Checkout session for ChemCalc Pro upgrade.
   Called by stripe-checkout.js on the front end.

   Required environment secrets (set in Supabase dashboard):
     STRIPE_SECRET_KEY  — sk_live_...
   ============================================================ */

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  'https://chemcalc.co',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  try {
    const { priceId, email, userId, successUrl, cancelUrl } = await req.json();

    if (!priceId || !email || !userId) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields: priceId, email, userId' }),
        { status: 400, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeKey) throw new Error('STRIPE_SECRET_KEY not configured');

    // Create Stripe Checkout session via Stripe API
    const params = new URLSearchParams({
      'mode':                             'subscription',
      'customer_email':                   email,
      'line_items[0][price]':             priceId,
      'line_items[0][quantity]':          '1',
      'success_url':                      successUrl || 'https://chemcalc.co/estimate.html?upgrade=success',
      'cancel_url':                       cancelUrl  || 'https://chemcalc.co/estimate.html?upgrade=cancelled',
      'metadata[user_id]':                userId,
      'subscription_data[metadata][user_id]': userId,
    });

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${stripeKey}`,
        'Content-Type':  'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const session = await stripeRes.json();

    if (!stripeRes.ok) {
      console.error('Stripe error:', session);
      return new Response(
        JSON.stringify({ error: session.error?.message || 'Stripe error' }),
        { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ url: session.url }),
      { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );

  } catch (err) {
    console.error('create-checkout error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }
});
