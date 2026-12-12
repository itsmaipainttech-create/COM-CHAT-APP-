import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { identifier } = await req.json();
    const cleaned = String(identifier ?? '').trim();
    if (cleaned.length < 2) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Enter your admission number or full name.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceRoleKey);

    const normalizedAdm = cleaned.replace(/\s+/g, '').toLowerCase();

    const { data: admMatches, error: admErr } = await admin
      .from('profiles')
      .select('id, account_status')
      .eq('admission_number_normalized', normalizedAdm)
      .limit(1);

    if (admErr) throw admErr;

    let targetProfile = admMatches?.[0] ?? null;

    if (!targetProfile) {
      const { data: nameMatches, error: nameErr } = await admin
        .from('profiles')
        .select('id, account_status')
        .ilike('full_name', cleaned)
        .limit(2);

      if (nameErr) throw nameErr;

      if (!nameMatches || nameMatches.length === 0) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Invalid credentials or account not found.' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      if (nameMatches.length > 1) {
        return new Response(
          JSON.stringify({
            ok: false,
            ambiguous: true,
            error: 'Multiple accounts share this full name. Please sign in using your unique admission number.',
          }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      targetProfile = nameMatches[0];
    }

    const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(targetProfile.id);
    if (userErr || !userRes?.user?.email) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Account sign-in handle unavailable.' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        email: userRes.user.email,
        account_status: targetProfile.account_status,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Unable to resolve identity.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
