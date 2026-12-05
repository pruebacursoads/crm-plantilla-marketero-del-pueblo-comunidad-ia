// Puerta única hacia el modelo de IA. El resto del CRM sigue hablando "formato Gemini"
// (contents/parts); aquí se decide si se envía a Google directo o a OpenRouter.
// Si existe OPENROUTER_API_KEY se usa OpenRouter; si no, Google (GOOGLE_AI_API_KEY).

export function usingOpenRouter() {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

export function aiApiKey() {
  return process.env.OPENROUTER_API_KEY?.trim() || process.env.GOOGLE_AI_API_KEY?.trim() || "";
}

type GeminiPart = { text?: string; inlineData?: { mimeType: string; data: string } };
type GeminiBody = {
  contents: Array<{ role: string; parts: GeminiPart[] }>;
  generationConfig?: { temperature?: number; maxOutputTokens?: number; responseMimeType?: string };
};
export type ModelResult = { ok: boolean; status: number; payload: any };

function audioFormat(mime: string) {
  const value = mime.toLowerCase();
  if (value.includes("wav")) return "wav";
  if (value.includes("mpeg") || value.includes("mp3")) return "mp3";
  if (value.includes("aac")) return "aac";
  if (value.includes("flac")) return "flac";
  if (value.includes("mp4") || value.includes("m4a")) return "m4a";
  return "ogg"; // las notas de voz de WhatsApp llegan como audio/ogg (opus)
}

function toOpenRouterContent(parts: GeminiPart[]) {
  return parts.flatMap((part): Array<Record<string, unknown>> => {
    if (typeof part.text === "string") return [{ type: "text", text: part.text }];
    if (part.inlineData) {
      const { mimeType, data } = part.inlineData;
      if (mimeType.startsWith("audio/")) return [{ type: "input_audio", input_audio: { data, format: audioFormat(mimeType) } }];
      return [{ type: "image_url", image_url: { url: `data:${mimeType};base64,${data}` } }];
    }
    return [];
  });
}

// Mismo modelo de Gemini: "gemini-2.5-flash" pasa a "google/gemini-2.5-flash" en OpenRouter.
function openRouterModel(model: string) {
  return model.includes("/") ? model : `google/${model}`;
}

export async function callModel(apiKey: string, model: string, body: GeminiBody, timeoutMs: number): Promise<ModelResult> {
  if (!usingOpenRouter()) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: response.ok, status: response.status, payload: await response.json().catch(() => ({})) };
  }
  const config = body.generationConfig ?? {};
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "X-Title": process.env.CRM_BRAND_NAME?.trim() || "CRM WhatsApp" },
    body: JSON.stringify({
      model: openRouterModel(model),
      messages: body.contents.map((item) => ({ role: item.role === "model" ? "assistant" : "user", content: toOpenRouterContent(item.parts) })),
      temperature: config.temperature,
      max_tokens: config.maxOutputTokens,
      ...(config.responseMimeType === "application/json" ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw: any = await response.json().catch(() => ({}));
  const content = raw?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((part: any) => part?.text ?? "").join("") : typeof content === "string" ? content : "";
  // Se devuelve con la forma de Gemini para no tocar el resto del código.
  return {
    ok: response.ok && !raw?.error, status: response.status,
    payload: {
      error: raw?.error ? { message: typeof raw.error?.message === "string" ? raw.error.message : "sin detalle" } : undefined,
      candidates: [{ content: { parts: [{ text }] }, finishReason: raw?.choices?.[0]?.finish_reason ?? null }],
      usageMetadata: { promptTokenCount: Number(raw?.usage?.prompt_tokens ?? 0), candidatesTokenCount: Number(raw?.usage?.completion_tokens ?? 0) },
    },
  };
}
