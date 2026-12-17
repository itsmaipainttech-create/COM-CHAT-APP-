const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALLOWED_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Fenrir', 'Charon']);

function normalizeVoice(raw: unknown): string {
  const candidate = String(raw ?? 'Kore').trim();
  return ALLOWED_VOICES.has(candidate) ? candidate : 'Kore';
}

function cleanSpeechText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code snippet ')
    .replace(/[*_`~#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3200);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function ensureWavBase64(rawBase64: string, rawMimeType?: string): { audioBase64: string; mimeType: string } {
  const bytes = base64ToUint8Array(rawBase64);
  const hasRiffHeader =
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46;   // F

  if (hasRiffHeader || (rawMimeType && rawMimeType.includes('wav') && bytes.length > 44)) {
    return { audioBase64: rawBase64, mimeType: 'audio/wav' };
  }

  // Wrap raw 24kHz mono 16-bit PCM (audio/L16) with a standard 44-byte RIFF/WAVE header
  const sampleRateMatch = rawMimeType?.match(/rate=(\d+)/i);
  const sampleRate = sampleRateMatch ? Number(sampleRateMatch[1]) || 24000 : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;

  const wavBytes = new Uint8Array(44 + bytes.length);
  const view = new DataView(wavBytes.buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      wavBytes[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + bytes.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, bytes.length, true);
  wavBytes.set(bytes, 44);

  return {
    audioBase64: uint8ArrayToBase64(wavBytes),
    mimeType: 'audio/wav',
  };
}

async function synthesizeSpeech(
  apiKey: string,
  text: string,
  voiceName: string
): Promise<{ audioBase64: string; mimeType: string } | null> {
  const clean = cleanSpeechText(text);
  if (!clean) return null;

  const validVoice = normalizeVoice(voiceName);
  const interactionsModels = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

  for (const modelName of interactionsModels) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'aistudio-build',
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: modelName,
            input: clean,
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: 'en-US',
                  voice: validVoice,
                },
              ],
            },
            store: false,
          }),
        }
      );
      clearTimeout(timer);

      if (!res.ok) {
        continue;
      }

      const data = await res.json().catch(() => null);
      if (data?.output_audio?.data) {
        return ensureWavBase64(data.output_audio.data, data.output_audio.mime_type || 'audio/wav');
      }
      const audioOutput = Array.isArray(data?.outputs)
        ? data.outputs.find((o: { type?: string; data?: string }) => o?.type === 'audio' && o?.data)
        : null;
      if (audioOutput?.data) {
        return ensureWavBase64(audioOutput.data, audioOutput.mime_type || 'audio/wav');
      }
    } catch {
      // Try next TTS model
    }
  }

  // Fallback to Gemini 2.5 Flash Preview TTS via generateContent
  const fallbackModels = ['gemini-2.5-flash-preview-tts'];
  for (const modelName of fallbackModels) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'aistudio-build',
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: clean }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: validVoice },
                },
              },
            },
          }),
        }
      );
      clearTimeout(timer);

      if (!res.ok) continue;

      const data = await res.json().catch(() => null);
      const parts = data?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (part?.inlineData?.data) {
          return ensureWavBase64(part.inlineData.data, part.inlineData.mimeType);
        }
      }
    } catch {
      // Ignore and continue
    }
  }
  return null;
}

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
    const message = String(body?.message ?? body?.text ?? '').trim();
    const mode = String(body?.mode ?? 'chat');
    const targetLanguage = String(body?.targetLanguage ?? 'Auto').trim();
    const voiceName = normalizeVoice(body?.voiceName);
    const departmentName = String(body?.departmentName ?? 'Computer Science').trim();
    const programmeLevel = String(body?.programmeLevel ?? '').trim();
    const userName = String(body?.userName ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const appContext = String(body?.appContext ?? '').trim().slice(0, 8000);
    const audioBase64 = String(body?.audioBase64 ?? '').trim();
    const mimeType = String(body?.mimeType ?? 'audio/webm').trim();
    const rawHistory = Array.isArray(body?.history) ? body.history : [];

    // Dedicated fast Text-to-Speech mode for all 5 voices
    if (mode === 'tts') {
      if (!message) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Text is required for speech playback.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const audio = await synthesizeSpeech(apiKey, message, voiceName);
      if (!audio) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Voice synthesis is temporarily busy.' }),
          { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, audioBase64: audio.audioBase64, mimeType: audio.mimeType, voiceName }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const isVoiceTurn = mode === 'voice_turn' && Boolean(audioBase64);
    if (!isVoiceTurn && (!message || message.length > 6000)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Please enter a message (max 6,000 characters).' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const levelContext = programmeLevel ? ` (${programmeLevel})` : '';
    const systemInstruction = [
      `You are ZACAST AI, a fast, friendly academic and communication assistant built into ZACAST STUDENT CONNECT for ${departmentName}${levelContext} students and lecturers at Zamfara College of Arts, Science and Technology (ZACAST), Gusau.`,
      userName
        ? `User Identity Memory: You are chatting with ${userName}. Remember their name across turns and address them naturally by name when helpful. If they ask you to remember a preferred name or nickname, acknowledge and use it.`
        : '',
      'Capabilities:',
      '- Answer questions clearly and concisely in English, Hausa, Arabic, French, or whatever language the user writes or speaks in.',
      '- Translate text accurately between Hausa, English, Arabic, French, Yoruba, Igbo, and Nigerian Pidgin while preserving tone and meaning.',
      `- Help ${departmentName} students understand coursework, programming, assignments, exams, and summarize lecture notes cleanly.`,
      '- STRICT READ-ONLY RULE: You have read-only access to the app data snapshot below (chats, groups, announcements, documents, statuses, notifications, calls, directory). Answer questions accurately from it, but you CANNOT and MUST NEVER delete, clear, edit, send, or modify any messages, accounts, groups, documents, statuses, or records. If asked to delete or alter anything, politely explain that you only have read-only viewing access.',
      isVoiceTurn
        ? '- Voice conversation mode: Transcribe the audio accurately and give a warm, direct spoken reply (1 to 4 concise sentences, no markdown). Respond ONLY as valid JSON: {"transcript":"...","reply":"..."}.'
        : '- You may use *bold* for key headings and _italic_ for emphasis when helpful.',
      mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
        ? `Current task: Translate the user's text cleanly and naturally into ${targetLanguage}. Provide the translated text first, and only add a brief note if helpful.`
        : mode === 'summarize'
          ? 'Current task: Summarize the provided text clearly into key bullet points.'
          : '',
      appContext ? `\n${appContext}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const historyContents = rawHistory
      .slice(-8)
      .filter(
        (item: { role?: unknown; text?: unknown }) =>
          item &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.text === 'string' &&
          item.text.trim().length > 0
      )
      .map((item: { role: 'user' | 'assistant'; text: string }) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text.slice(0, 3000) }],
      }));

    const userPrompt =
      mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
        ? `Translate this into ${targetLanguage}:\n\n${message}`
        : message;

    const currentTurnParts = isVoiceTurn
      ? [
          { inlineData: { mimeType, data: audioBase64 } },
          {
            text: 'Listen to this audio, transcribe it faithfully in its spoken language, and provide your concise spoken reply as JSON {"transcript":"...","reply":"..."}.',
          },
        ]
      : [{ text: userPrompt }];

    // Prioritize active low-latency Gemini 3.5 / 4 models with automatic failover on high-demand spikes
    const candidateModels = isVoiceTurn
      ? ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']
      : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

    let rawOutput = '';
    let lastStatus = 500;
    let lastErrorMessage = 'ZACAST AI request failed.';

    for (let attempt = 0; attempt < candidateModels.length; attempt++) {
      const modelName = candidateModels[attempt];
      if (attempt === 2) {
        await new Promise((r) => setTimeout(r, 450));
      }

      const generationConfig: Record<string, unknown> = {};
      if (modelName === 'gemini-4-hydrogen') {
        generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
      }
      if (isVoiceTurn) {
        generationConfig.responseMimeType = 'application/json';
      }

      const requestBody: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [...historyContents, { role: 'user', parts: currentTurnParts }],
      };
      if (Object.keys(generationConfig).length > 0) {
        requestBody.generationConfig = generationConfig;
      }

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'aistudio-build',
          },
          body: JSON.stringify(requestBody),
        }
      );

      const payload = await geminiRes.json().catch(() => ({}));
      if (!geminiRes.ok) {
        lastStatus = geminiRes.status;
        lastErrorMessage = payload?.error?.message || `Gemini API returned ${geminiRes.status}`;
        if (
          geminiRes.status === 404 ||
          geminiRes.status === 400 ||
          geminiRes.status === 429 ||
          geminiRes.status >= 500
        ) {
          continue;
        }
        return new Response(
          JSON.stringify({ ok: false, error: lastErrorMessage }),
          { status: geminiRes.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const parts = payload?.candidates?.[0]?.content?.parts || [];
      rawOutput = parts
        .map((p: { text?: string }) => p.text || '')
        .join('')
        .trim();
      if (rawOutput) break;
    }

    if (!rawOutput) {
      return new Response(
        JSON.stringify({ ok: false, error: lastErrorMessage || 'ZACAST AI returned an empty response.' }),
        { status: lastStatus === 200 ? 502 : lastStatus, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (isVoiceTurn) {
      let transcript = 'Voice message';
      let reply = rawOutput;
      try {
        const cleaned = rawOutput.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned) as { transcript?: string; reply?: string };
        if (parsed.transcript) transcript = parsed.transcript.trim();
        if (parsed.reply) reply = parsed.reply.trim();
      } catch {
        // Fallback to raw text reply
      }

      const audio = await synthesizeSpeech(apiKey, reply, voiceName);
      return new Response(
        JSON.stringify({
          ok: true,
          transcript,
          reply,
          audioBase64: audio?.audioBase64 ?? null,
          mimeType: audio?.mimeType ?? null,
          voiceName,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ ok: true, reply: rawOutput }), {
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
