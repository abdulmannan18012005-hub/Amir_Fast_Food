import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const GEMINI_MODEL_ID = 'gemini-3.5-flash-lite';

export interface GeminiTokenUsage {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
}

export interface GeminiCallParams {
  model: string;
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userText: string;
  abortSignal?: AbortSignal;
}

export interface GeminiCallResult {
  text: string;
  usage: GeminiTokenUsage;
}

export type GeminiTransportFn = (params: GeminiCallParams) => Promise<GeminiCallResult>;

// Cache stateless SDK instances by API key so parallel requests reuse client config with zero shared session state.
const _clientByKey = new Map<string, GoogleGenAI>();

function getGeminiClient(apiKey: string): GoogleGenAI {
  const existing = _clientByKey.get(apiKey);
  if (existing) return existing;
  if (_clientByKey.size > 4) _clientByKey.clear();
  const client = new GoogleGenAI({ apiKey });
  _clientByKey.set(apiKey, client);
  return client;
}

export function getConfiguredGeminiModel(): string {
  const configured = (process.env.GEMINI_MODEL || '').trim();
  return configured || GEMINI_MODEL_ID;
}

export class GeminiProviderError extends Error {
  readonly kind: 'missing_key' | 'invalid_key' | 'rate_limited' | 'timeout' | 'provider_error';
  readonly statusCode?: number;

  constructor(
    message: string,
    kind: 'missing_key' | 'invalid_key' | 'rate_limited' | 'timeout' | 'provider_error',
    statusCode?: number
  ) {
    super(message);
    this.name = 'GeminiProviderError';
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

function classifyGeminiError(err: any): GeminiProviderError {
  if (err instanceof GeminiProviderError) return err;
  const status = Number(err?.status ?? err?.statusCode ?? err?.code) || undefined;
  const msg = String(err?.message || '').toLowerCase();

  if (err?.name === 'AbortError' || msg.includes('abort') || msg.includes('timed out') || msg.includes('timeout')) {
    return new GeminiProviderError('Gemini request timed out.', 'timeout', status);
  }
  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api key not valid') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission denied')
  ) {
    return new GeminiProviderError('Invalid or unauthorized Gemini API key.', 'invalid_key', status || 401);
  }
  if (
    status === 429 ||
    status === 503 ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable')
  ) {
    return new GeminiProviderError('Gemini capacity temporarily unavailable.', 'rate_limited', status || 429);
  }
  return new GeminiProviderError('Gemini request failed.', 'provider_error', status);
}

const defaultGeminiTransport: GeminiTransportFn = async (params) => {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new GeminiProviderError('GEMINI_API_KEY is missing', 'missing_key');
  }

  const ai = getGeminiClient(apiKey);
  const contents = [
    ...params.history.map((m) => ({
      role: (m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
      parts: [{ text: m.content }],
    })),
    {
      role: 'user' as const,
      parts: [{ text: params.userText }],
    },
  ];

  const res = await ai.models.generateContent({
    model: params.model,
    contents,
    config: {
      systemInstruction: params.systemPrompt,
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.MINIMAL,
        includeThoughts: false,
      },
      temperature: 0.3,
      maxOutputTokens: 1024,
      abortSignal: params.abortSignal,
    },
  });

  const content = String(res.text || '').trim();
  if (!content) {
    throw new Error('Empty model reply');
  }

  const usageMeta = res.usageMetadata;
  return {
    text: content,
    usage: {
      promptTokens: Number(usageMeta?.promptTokenCount || 0),
      outputTokens: Number(usageMeta?.candidatesTokenCount || 0),
      thinkingTokens: Number(usageMeta?.thoughtsTokenCount || 0),
      totalTokens: Number(usageMeta?.totalTokenCount || 0),
    },
  };
};

// Optional hook strictly for local unit & concurrency test harnesses (never used in production handlers)
let _testTransportOverride: GeminiTransportFn | null = null;

export function setGeminiTransportForTesting(fn: GeminiTransportFn | null): void {
  _testTransportOverride = fn;
}

export function hasConfiguredGeminiKeyOrTestTransport(): boolean {
  return Boolean(_testTransportOverride || (process.env.GEMINI_API_KEY || '').trim());
}

function sleepMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function callGeminiModel(params: {
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userText: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}): Promise<GeminiCallResult> {
  const model = getConfiguredGeminiModel();
  const transport = _testTransportOverride || defaultGeminiTransport;
  const maxRetries = Math.min(2, Math.max(0, params.maxRetries ?? 2));
  const totalBudgetMs = params.timeoutMs ?? 15000;
  const baseBackoffMs = params.baseBackoffMs ?? 250;
  const deadline = Date.now() + totalBudgetMs;

  let lastErr: GeminiProviderError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 150) {
      throw new GeminiProviderError('Gemini request timed out.', 'timeout');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), remainingMs);
    try {
      const result = await transport({
        model,
        systemPrompt: params.systemPrompt,
        history: params.history,
        userText: params.userText,
        abortSignal: controller.signal,
      });
      clearTimeout(timeoutId);
      return result;
    } catch (err: any) {
      clearTimeout(timeoutId);
      const classified = classifyGeminiError(err);
      lastErr = classified;

      if (classified.kind !== 'rate_limited' || attempt >= maxRetries) {
        console.error(`[AmirBot] Model ${model} failed: kind=${classified.kind} status=${classified.statusCode ?? 'none'}`);
        throw classified;
      }

      const waitMs = Math.min(1800, baseBackoffMs * Math.pow(2, attempt) + Math.floor(Math.random() * 180));
      if (Date.now() + waitMs + 300 >= deadline) {
        throw classified;
      }
      await sleepMs(waitMs);
    }
  }

  throw lastErr || new GeminiProviderError('Gemini request failed.', 'provider_error');
}
