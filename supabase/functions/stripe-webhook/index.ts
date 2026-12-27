/* ============================================================
   stripe-webhook/index.ts — Supabase Edge Function
   Handles Stripe webhook events to keep user tier in sync.

   Events handled:
     checkout.session.completed      → set tier = 'pro', store IDs
     customer.subscription.deleted   → set tier = 'free'
     invoice.payment_failed          → set tier = 'free'

   Required environment secrets (set in Supabase dashboard):
     STRIPE_SECRET_KEY         — sk_live_...
     STRIPE_WEBHOOK_SECRET     — whsec_... (from Stripe webhook endpoint)
     SUPABASE_URL              — auto-provided by Supabase
     SUPABASE_SERVICE_ROLE_KEY — auto-provided by Supabase
   ============================================================ */

import { serve }       from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

/* ── Stripe signature verification ──────────────────────── */
async function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string
): Promise<boolean> {
  const parts     = sigHeader.split(',');
  const timestamp = parts.find(p => p.startsWith('t='))?.split('=')[1];
  const signature = parts.find(p => p.startsWith('v1='))?.split('=')[1];
  if (!timestamp || !signature) return false;

  const signedPayload = `${timestamp}.${payload}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
  const expected = Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return expected === signature;
}

/* ── Update profile tier in Supabase ────────────────────── */
async function updateUserTier(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  updates: Record<string, string | null>
) {
  const { error } = await supabase
    .from('profiles')
    .update(updates)
    .eq('id', userId);
  if (error) console.error('Profile update error:', error);
}

/* ── Find user by Stripe customer ID ────────────────────── */
async function findUserByCustomerId(
  supabase: ReturnType<typeof createClient>,
  customerId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('stripe_customer_id', customerId)
    .single();
  if (error || !data) return null;
  return data.id;
}

/* ── Main handler ────────────────────────────────────────── */
serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const supabaseUrl   = Deno.env.get('SUPABASE_URL')!;
  const serviceKey    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  if (!webhookSecret) {
    console.error('STRIPE_WEBHOOK_SECRET not configured');
    return new Response('Webhook secret not configured', { status: 500 });
  }

  const body      = await req.text();
  const sigHeader = req.headers.get('stripe-signature') || '';

  const valid = await verifyStripeSignature(body, sigHeader, webhookSecret);
  if (!valid) {
    console.error('Invalid Stripe signature');
    return new Response('Invalid signature', { status: 400 });
  }

  const event = JSON.parse(body);
  const supabase = createClient(supabaseUrl, serviceKey);

  try {
    switch (event.type) {

      /* ── Payment successful: upgrade to Pro ── */
      case 'checkout.session.completed': {
        const session  = event.data.object;
        const userId   = session.metadata?.user_id;
        const custId   = session.customer;
        const subId    = session.subscription;
        if (!userId) { console.error('No user_id in session metadata'); break; }
        await updateUserTier(supabase, userId, {
          tier:                    'pro',
          stripe_customer_id:      custId,
          stripe_subscription_id:  subId,
          subscription_status:     'active',
        });
        console.log(`Upgraded user ${userId} to Pro`);
        break;
      }

      /* ── Subscription cancelled: downgrade to Free ── */
      case 'customer.subscription.deleted': {
        const sub      = event.data.object;
        const custId   = sub.customer;
        const userId   = await findUserByCustomerId(supabase, custId);
        if (!userId) { console.error('No user found for customer', custId); break; }
        await updateUserTier(supabase, userId, {
          tier:                    'free',
          stripe_subscription_id:  null,
          subscription_status:     'cancelled',
        });
        console.log(`Downgraded user ${userId} to Free (subscription deleted)`);
        break;
      }

      /* ── Payment failed: downgrade to Free ── */
      case 'invoice.payment_failed': {
        const invoice  = event.data.object;
        const custId   = invoice.customer;
        const userId   = await findUserByCustomerId(supabase, custId);
        if (!userId) { console.error('No user found for customer', custId); break; }
        await updateUserTier(supabase, userId, {
          tier:                'free',
          subscription_status: 'past_due',
        });
        console.log(`Downgraded user ${userId} to Free (payment failed)`);
        break;
      }

      default:
        // Unhandled event type — ignore silently
        break;
    }
  } catch (err) {
    console.error('Webhook handler error:', err);
    return new Response('Handler error', { status: 500 });
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
