const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Fenrir', 'Charon']);
const normVoice = (v: unknown) => (VOICES.has(String(v ?? 'Kore').trim()) ? String(v).trim() : 'Kore');
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();

function cleanSpeech(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' code snippet ').replace(/[*_`~#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 3200);
}

function ensureWavBase64(rawBase64: string, rawMime?: string) {
  const bin = atob(rawBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const isRiff = bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  if (isRiff || (rawMime?.includes('wav') && bytes.length > 44)) return { audioBase64: rawBase64, mimeType: 'audio/wav' };

  const rate = Number(rawMime?.match(/rate=(\d+)/i)?.[1]) || 24000;
  const wav = new Uint8Array(44 + bytes.length);
  const v = new DataView(wav.buffer);
  const put = (o: number, s: string) => { for (let i = 0; i < s.length; i++) wav[o + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, 36 + bytes.length, true); put(8, 'WAVE'); put(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  put(36, 'data'); v.setUint32(40, bytes.length, true); wav.set(bytes, 44);

  let out = '';
  for (let i = 0; i < wav.length; i += 0x8000) out += String.fromCharCode(...wav.subarray(i, i + 0x8000));
  return { audioBase64: btoa(out), mimeType: 'audio/wav' };
}

function extractInteractionAudio(d: unknown): { data: string; mime?: string } | null {
  const obj = d as {
    output_audio?: { data?: string; mime_type?: string };
    outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
    steps?: Array<{ content?: Array<{ type?: string; data?: string; mime_type?: string }> }>;
  } | null;
  if (!obj) return null;
  if (obj.output_audio?.data) return { data: obj.output_audio.data, mime: obj.output_audio.mime_type };
  const out = obj.outputs?.find((o) => o?.type === 'audio' && o?.data);
  if (out?.data) return { data: out.data, mime: out.mime_type };
  for (const st of obj.steps || []) {
    for (const part of st?.content || []) {
      if (part?.type === 'audio' && part?.data) return { data: part.data, mime: part.mime_type };
    }
  }
  return null;
}

async function synthesizeSpeech(apiKey: string, text: string, voiceName: string) {
  const clean = cleanSpeech(text);
  if (!clean) return null;
  const voice = normVoice(voiceName);
  const cacheKey = `${voice}:${clean}`;
  const hit = ttsCache.get(cacheKey);
  if (hit) return hit;

  for (const model of ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']) {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 11000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'aistudio-build' },
        signal: ac.signal,
        body: JSON.stringify({
          model,
          input: [{ type: 'text', text: clean }],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ language: 'en-US', voice }] },
          store: false,
        }),
      });
      clearTimeout(t);
      if (!r.ok) continue;
      const d = await r.json().catch(() => null);
      const found = extractInteractionAudio(d);
      if (found?.data) {
        const res = ensureWavBase64(found.data, found.mime);
        if (ttsCache.size >= 36) ttsCache.clear();
        ttsCache.set(cacheKey, res);
        return res;
      }
    } catch { /* try next TTS model */ }
  }

  const fbModels = ['gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview'];
  for (let i = 0; i < fbModels.length; i++) {
    if (i === 2) await new Promise((r) => setTimeout(r, 650));
    const model = fbModels[i];
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 14000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'aistudio-build' },
        signal: ac.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: clean }] }],
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
        }),
      });
      clearTimeout(t);
      if (r.ok) {
        const d = await r.json().catch(() => null);
        for (const p of d?.candidates?.[0]?.content?.parts || []) {
          if (p?.inlineData?.data) {
            const res = ensureWavBase64(p.inlineData.data, p.inlineData.mimeType);
            if (ttsCache.size >= 36) ttsCache.clear();
            ttsCache.set(cacheKey, res);
            return res;
          }
        }
      }
    } catch { /* try next */ }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const apiKey = Deno.env.get('GEMINI_API_KEY')?.trim();
    if (!apiKey) return jsonRes({ ok: false, error: 'GEMINI_API_KEY is not configured in Supabase Edge Function secrets.' }, 503);

    const body = await req.json();
    const message = String(body?.message ?? body?.text ?? '').trim();
    const mode = String(body?.mode ?? 'chat');
    const targetLanguage = String(body?.targetLanguage ?? 'Auto').trim();
    const voiceName = normVoice(body?.voiceName);
    const dept = String(body?.departmentName ?? 'Computer Science').trim();
    const level = String(body?.programmeLevel ?? '').trim();
    const userName = String(body?.userName ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const appContext = String(body?.appContext ?? '').trim().slice(0, 8000);
    const audioBase64 = String(body?.audioBase64 ?? '').trim();
    const mimeType = String(body?.mimeType ?? 'audio/webm').trim();
    const rawHistory = Array.isArray(body?.history) ? body.history : [];
    const att = body?.attachment as { data?: string; mimeType?: string; name?: string; textContent?: string } | null;
    const attData = typeof att?.data === 'string' ? att.data.trim() : '';
    const attMime = typeof att?.mimeType === 'string' ? att.mimeType.trim() : '';
    const attName = typeof att?.name === 'string' ? att.name.trim().slice(0, 120) : '';
    const attText = typeof att?.textContent === 'string' ? att.textContent.trim().slice(0, 16000) : '';

    if (mode === 'tts') {
      if (!message) return jsonRes({ ok: false, error: 'Text is required for speech playback.' }, 400);
      const audio = await synthesizeSpeech(apiKey, message, voiceName);
      if (!audio) return jsonRes({ ok: false, error: 'Voice synthesis is temporarily busy.' }, 503);
      return jsonRes({ ok: true, audioBase64: audio.audioBase64, mimeType: audio.mimeType, voiceName });
    }

    const isVoiceTurn = mode === 'voice_turn' && Boolean(audioBase64);
    if (!isVoiceTurn && ((!message && !attData && !attText) || message.length > 8000)) {
      return jsonRes({ ok: false, error: 'Please enter a message (max 8,000 characters).' }, 400);
    }

    const modeHint =
      mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
        ? `Translate cleanly into ${targetLanguage}.`
        : mode === 'summarize'
          ? 'Summarize cleanly into structured key bullet points and takeaways.'
          : mode === 'study'
            ? 'Tutor step-by-step from first principles with clear examples, formulas, or clean code.'
            : mode === 'quiz'
              ? 'Generate a 5-question ZACAST practice quiz followed by an Answer Key with explanations.'
              : '';

    const actionGuide = isVoiceTurn
      ? ''
      : [
          'IN-APP ACTIONS (only when user explicitly commands you to act in their own account):',
          'Append ONE <ZACAST_ACTION>{...}</ZACAST_ACTION> JSON tag at the very end of your reply:',
          '- DM: {"type":"send_direct_message","recipientQuery":"<name/adm/~username>","messageText":"<text>"}',
          '- Group msg: {"type":"send_group_message","groupQuery":"<group>","messageText":"<text>"}',
          '- Open chat: {"type":"open_chat","query":"<name or group>"}',
          '- Navigate: {"type":"navigate_tab","tab":"chats|groups|status|calls|documents|directory|lecturer|notifications|profile|admin|tools","toolsTab":"timetable|deadlines|cgpa|saved"}',
          '- Timetable: {"type":"add_timetable_class","day":"Mon|Tue|Wed|Thu|Fri|Sat","courseCode":"CSC 201","courseTitle":"...","startTime":"08:00","endTime":"10:00","venue":"..."}',
          '- Deadline: {"type":"add_deadline","courseCode":"CSC 201","kind":"assignment|test|exam|project","title":"...","dueDate":"YYYY-MM-DD"}',
          '- Theme: {"type":"set_theme","theme":"dark|light"} | Status: {"type":"post_status","text":"..."} | Bio: {"type":"update_bio","about":"..."} | Clear chat: {"type":"clear_chat","chatQuery":"..."}',
          'Only act within signed-in user own scope; never alter other users or accounts.',
        ].join('\n');

    const sys = [
      `You are ZACAST AI — a powerful, warm academic tutor, translator, and action-ready student assistant in ZACAST STUDENT CONNECT for ${dept}${level ? ` (${level})` : ''} at ZACAST Gusau.`,
      userName ? `You are chatting with ${userName}. Remember their name across turns.` : '',
      'Answer clearly with deep accuracy in English, Hausa, Arabic, French, Yoruba, Igbo, or Pidgin; solve assignments & analyze uploaded notes/images step-by-step.',
      actionGuide,
      isVoiceTurn ? 'Transcribe the audio and give a concise spoken reply (1-4 sentences, no markdown). Respond ONLY as valid JSON: {"transcript":"...","reply":"..."}.' : 'Use *bold* and _italic_ when helpful.',
      modeHint,
      appContext ? `\n${appContext}` : '',
    ].filter(Boolean).join('\n');

    const history = rawHistory
      .slice(-12)
      .filter((i: { role?: unknown; text?: unknown }) => i && (i.role === 'user' || i.role === 'assistant') && typeof i.text === 'string' && i.text.trim())
      .map((i: { role: 'user' | 'assistant'; text: string }) => ({ role: i.role === 'assistant' ? 'model' : 'user', parts: [{ text: i.text.slice(0, 3500) }] }));

    const basePrompt = mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
      ? `Translate this into ${targetLanguage}:\n\n${message}`
      : message || (attName ? `Analyze and explain the attached file (${attName}).` : 'Analyze this attachment.');
    const fullPrompt = attText ? `${basePrompt}\n\n[Attached File: ${attName || 'notes.txt'}]\n${attText}` : basePrompt;

    const parts: Array<Record<string, unknown>> = [];
    if (isVoiceTurn) {
      parts.push({ inlineData: { mimeType, data: audioBase64 } });
      parts.push({ text: 'Transcribe this audio faithfully and reply concisely as JSON {"transcript":"...","reply":"..."}.' });
    } else {
      if (attData && attMime) parts.push({ inlineData: { mimeType: attMime, data: attData } });
      parts.push({ text: fullPrompt });
    }

    const deepThink = mode === 'study' || mode === 'quiz' || mode === 'summarize' || Boolean(attData || attText);
    const models = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
    let rawOutput = '', lastStatus = 500, lastErr = 'ZACAST AI request failed.';

    for (let idx = 0; idx < models.length; idx++) {
      const model = models[idx];
      if (idx === 2) await new Promise((r) => setTimeout(r, 450));
      const generationConfig: Record<string, unknown> = {};
      if (deepThink && !isVoiceTurn) {
        generationConfig.thinkingConfig = { thinkingLevel: model === 'gemini-4-hydrogen' ? 'LOW' : 'MEDIUM' };
      }
      if (isVoiceTurn) generationConfig.responseMimeType = 'application/json';

      const reqBody: Record<string, unknown> = { systemInstruction: { parts: [{ text: sys }] }, contents: [...history, { role: 'user', parts }] };
      if (Object.keys(generationConfig).length) reqBody.generationConfig = generationConfig;

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 20000);
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'aistudio-build' },
          signal: ac.signal,
          body: JSON.stringify(reqBody),
        });
        clearTimeout(timer);
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          lastStatus = res.status;
          lastErr = payload?.error?.message || `Gemini API returned ${res.status}`;
          if (res.status === 404 || res.status === 400 || res.status === 429 || res.status >= 500) continue;
          return jsonRes({ ok: false, error: lastErr }, res.status);
        }
        rawOutput = (payload?.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || '').join('').trim();
        if (rawOutput) break;
      } catch (e) {
        clearTimeout(timer);
        lastStatus = 504;
        lastErr = e instanceof Error ? e.message : 'Request timed out';
      }
    }

    if (!rawOutput) return jsonRes({ ok: false, error: lastErr || 'Empty response.' }, lastStatus === 200 ? 502 : lastStatus);

    if (isVoiceTurn) {
      let transcript = 'Voice message', reply = rawOutput;
      try {
        const parsed = JSON.parse(rawOutput.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()) as { transcript?: string; reply?: string };
        if (parsed.transcript) transcript = parsed.transcript.trim();
        if (parsed.reply) reply = parsed.reply.trim();
      } catch { /* fallback to raw */ }
      const audio = await synthesizeSpeech(apiKey, reply, voiceName);
      return jsonRes({ ok: true, transcript, reply, audioBase64: audio?.audioBase64 ?? null, mimeType: audio?.mimeType ?? null, voiceName });
    }

    return jsonRes({ ok: true, reply: rawOutput });
  } catch (err) {
    return jsonRes({ ok: false, error: err instanceof Error ? err.message : 'Unable to reach ZACAST AI.' }, 500);
  }
});
