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
    const apiKey = Deno.env.get('GEMINI_API_KEY')?.trim();
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: 'GEMINI_API_KEY is not configured in Supabase Edge Function secrets.',
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json();
    const message = String(body?.message ?? '').trim();
    const mode = String(body?.mode ?? 'chat');
    const targetLanguage = String(body?.targetLanguage ?? 'Auto').trim();
    const rawHistory = Array.isArray(body?.history) ? body.history : [];

    if (!message || message.length > 6000) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Please enter a message (max 6,000 characters).' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const systemInstruction = [
      'You are ZACAST AI, an intelligent, friendly academic and communication assistant built into ZACAST CS CONNECT for Computer Science Department (ND 2) students and lecturers at Zamfara College of Arts, Science and Technology (ZACAST).',
      'Capabilities:',
      '- Answer questions clearly and concisely in English, Hausa, Arabic, French, or whatever language the user writes in.',
      '- Translate text accurately between Hausa, English, Arabic, French, Yoruba, Igbo, and Nigerian Pidgin while preserving tone and meaning.',
      '- Help ND 2 Computer Science students understand programming, algorithms, databases, networking, and assignments, and summarize lecture notes cleanly.',
      '- You may use *bold* for key headings and _italic_ for emphasis when helpful.',
      mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
        ? `Current task: Translate the user's text cleanly and naturally into ${targetLanguage}. Provide the translated text first, and only add a brief note if helpful.`
        : mode === 'summarize'
          ? 'Current task: Summarize the provided text clearly into key bullet points.'
          : '',
    ]
      .filter(Boolean)
      .join('\n');

    const historyContents = rawHistory
      .slice(-10)
      .filter(
        (item: { role?: unknown; text?: unknown }) =>
          item &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.text === 'string' &&
          item.text.trim().length > 0
      )
      .map((item: { role: 'user' | 'assistant'; text: string }) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text.slice(0, 4000) }],
      }));

    const userPrompt =
      mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
        ? `Translate this into ${targetLanguage}:\n\n${message}`
        : message;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [...historyContents, { role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        }),
      }
    );

    const payload = await geminiRes.json();
    if (!geminiRes.ok) {
      const errMsg = payload?.error?.message || 'ZACAST AI request failed.';
      return new Response(
        JSON.stringify({ ok: false, error: errMsg }),
        { status: geminiRes.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const reply = parts
      .map((p: { text?: string }) => p.text || '')
      .join('')
      .trim();

    if (!reply) {
      return new Response(
        JSON.stringify({ ok: false, error: 'ZACAST AI returned an empty response.' }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ ok: true, reply }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Unable to reach ZACAST AI.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
