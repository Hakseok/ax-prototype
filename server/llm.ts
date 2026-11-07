// Relay to the local language model (Ollama) for the AI assistant (D-78). The browser decides which
// tools to run and runs them with the app's own calculation functions; this relay only fixes the
// model and its settings, applies a time limit and streams Ollama's answer back unchanged.
import type http from 'node:http';
import { config } from './config.ts';

export interface LlmStatus {
  available: boolean;
  model: string;
  /** The model is in memory (the first question after loading takes 20–30 s). */
  loaded: boolean;
  error?: string;
}

const ollama = (path: string, init: RequestInit = {}, timeoutMs = 5000) =>
  fetch(`${config.llm.url}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });

export async function llmStatus(): Promise<LlmStatus> {
  const base = { model: config.llm.model };
  try {
    const tags = (await (await ollama('/api/tags')).json()) as { models: { name: string }[] };
    if (!tags.models.some((m) => m.name === config.llm.model)) {
      return { ...base, available: false, loaded: false, error: `모델 ${config.llm.model}이(가) 설치되어 있지 않습니다 (ollama pull ${config.llm.model})` };
    }
    const ps = (await (await ollama('/api/ps')).json()) as { models: { name: string }[] };
    return { ...base, available: true, loaded: ps.models.some((m) => m.name === config.llm.model) };
  } catch {
    return { ...base, available: false, loaded: false, error: `Ollama(${config.llm.url})에 연결할 수 없습니다` };
  }
}

/** Load the model into memory so the first question does not wait for it. */
export async function warmUp() {
  const s = await llmStatus();
  if (!s.available || s.loaded) return s;
  const t0 = Date.now();
  await ollama('/api/generate', { method: 'POST', body: JSON.stringify({ model: config.llm.model, keep_alive: config.llm.keepAlive }) }, config.llm.timeoutMs).catch(() => null);
  console.log(`로컬 LLM ${config.llm.model} 적재 ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  return llmStatus();
}

interface ChatBody {
  messages?: unknown;
  tools?: unknown;
  stream?: unknown;
  /** Only compute the prompt (cache warm-up): one output token. */
  warm?: unknown;
}

const MAX_MESSAGES = 24;

/** POST /api/llm/chat: messages (+ tools) in, Ollama's response out (NDJSON when streaming). */
export async function relayChat(body: ChatBody, res: http.ServerResponse) {
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > MAX_MESSAGES) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: `messages는 1~${MAX_MESSAGES}개여야 합니다` }));
  }
  const stream = body.stream === true;
  const upstream = await ollama(
    '/api/chat',
    {
      method: 'POST',
      body: JSON.stringify({
        model: config.llm.model,
        messages: body.messages,
        ...(Array.isArray(body.tools) ? { tools: body.tools } : {}),
        stream,
        // Non-thinking answers, and the same answer for the same question and data.
        think: false,
        keep_alive: config.llm.keepAlive,
        options: { temperature: 0, seed: 7, num_predict: body.warm === true ? 1 : 400 }
      })
    },
    config.llm.timeoutMs
  ).catch((e: unknown) => {
    throw new Error(`로컬 LLM 응답 없음: ${e instanceof Error ? e.message : String(e)}`);
  });
  if (!upstream.ok || !upstream.body) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: `로컬 LLM 오류 ${upstream.status}: ${await upstream.text()}` }));
  }
  res.writeHead(200, { 'Content-Type': stream ? 'application/x-ndjson; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  // Keep the tail to log Ollama's timing figures (prompt and output tokens, seconds).
  let tail = '';
  const dec = new TextDecoder();
  for await (const chunk of upstream.body) {
    res.write(chunk);
    tail = (tail + dec.decode(chunk, { stream: true })).slice(-4000);
  }
  res.end();
  const last = tail.trim().split('\n').pop() ?? '';
  try {
    const j = JSON.parse(last) as { prompt_eval_count?: number; prompt_eval_duration?: number; eval_count?: number; eval_duration?: number; total_duration?: number };
    const s = (ns?: number) => ((ns ?? 0) / 1e9).toFixed(1);
    console.log(`LLM ${Array.isArray(body.tools) ? '도구 선택' : '답 작성'}: 입력 ${j.prompt_eval_count ?? '-'}토큰 ${s(j.prompt_eval_duration)}초 · 출력 ${j.eval_count ?? '-'}토큰 ${s(j.eval_duration)}초 · 전체 ${s(j.total_duration)}초`);
  } catch {
    // Not JSON (cut short): nothing to log.
  }
}
