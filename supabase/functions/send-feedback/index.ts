// supabase/functions/send-feedback/index.ts
// Sends a calculator's feedback form by email through Resend.
//
// verify_jwt is OFF.
// Env: RESEND_API_KEY
// Files deployed together: index.ts

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildEmailHtml(
  calculatorName: string,
  feedbackType: string,
  description: string,
  browserInfo: string,
  replyEmail: string,
  sourceUrl: string
): string {
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#2c3e50;">
      <h2 style="color:#2c3e50;">Calculator Feedback: ${escapeHtml(calculatorName)}</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
        <tr><td style="padding:6px 0;font-weight:700;width:140px;">Type</td><td style="padding:6px 0;">${escapeHtml(feedbackType || 'Not specified')}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Calculator</td><td style="padding:6px 0;">${escapeHtml(calculatorName)}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Page</td><td style="padding:6px 0;">${escapeHtml(sourceUrl || 'Not provided')}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Browser/OS</td><td style="padding:6px 0;">${escapeHtml(browserInfo || 'Not provided')}</td></tr>
        <tr><td style="padding:6px 0;font-weight:700;">Reply to</td><td style="padding:6px 0;">${replyEmail ? escapeHtml(replyEmail) : 'Not provided'}</td></tr>
      </table>
      <div style="background:#f8f9fa;padding:16px 18px;border-radius:5px;white-space:pre-wrap;">${escapeHtml(description)}</div>
      <p style="font-size:12px;color:#7f8c8d;margin-top:30px;">
        Sent from the ${escapeHtml(calculatorName)} feedback form on chemcalc.co.
      </p>
    </div>
  `
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { calculatorName, feedbackType, description, browserInfo, replyEmail, sourceUrl } = await req.json()

    if (!calculatorName || !description) {
      throw new Error("Missing required fields: calculatorName or description")
    }

    const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')
    if (!RESEND_API_KEY) throw new Error("RESEND_API_KEY not set in Edge Function secrets")

    const resendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'ChemCalc Feedback <chemcalc-results@thinkandengage.com>',
        to: ['info@thinkandengage.com'],
        reply_to: replyEmail || undefined,
        subject: `Calculator Feedback: ${calculatorName}`,
        html: buildEmailHtml(calculatorName, feedbackType, description, browserInfo, replyEmail, sourceUrl)
      })
    })

    if (!resendResponse.ok) {
      const errorText = await resendResponse.text()
      console.error("Resend Error:", errorText)
      throw new Error(`Resend failed: ${resendResponse.status} ${resendResponse.statusText}`)
    }

    return new Response(
      JSON.stringify({ success: true, message: "Feedback sent successfully" }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (error) {
    console.error("send-feedback error:", (error as Error).message)
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    )
  }
})