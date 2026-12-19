import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../server/config.js';

interface Observation {
  label: string;
  status: string | number;
  detail: string;
  verified: boolean;
}

const observations: Observation[] = [];

function record(label: string, status: string | number, detail: string, verified: boolean): void {
  observations.push({ label, status, detail, verified });
}

async function probe(): Promise<void> {
  const config = loadConfig();
  const baseUrl = config.llamaBaseUrl;
  if (!baseUrl) {
    record('Live provider', 'not run', 'LLAMA_BASE_URL is not set; no live probe was run.', false);
    await writeNotes();
    process.stdout.write(
      'No LLAMA_BASE_URL set. Wrote docs/provider-notes.md with UNVERIFIED entries.\n',
    );
    return;
  }

  const root = baseUrl.replace(/\/+$/, '');
  const v1 = /\/v1$/i.test(root) ? root : `${root}/v1`;
  const headers: Record<string, string> = {};
  if (config.llamaApiKey) headers['authorization'] = `Bearer ${config.llamaApiKey}`;

  const timed = async (url: string, init?: RequestInit): Promise<Response> => {
    return fetch(url, {
      ...init,
      signal: AbortSignal.timeout(15_000),
      headers: { ...headers, ...(init?.headers ?? {}) },
    });
  };

  try {
    const response = await timed(`${v1}/models`);
    const text = await response.text();
    let shape = 'unparseable body';
    try {
      const parsed = JSON.parse(text) as { data?: Array<{ id?: string }> };
      if (Array.isArray(parsed.data)) {
        shape = `data[] with ${parsed.data.length} entries; first ids: ${parsed.data
          .slice(0, 3)
          .map((entry) => entry.id ?? '?')
          .join(', ')}`;
      }
    } catch {
      shape = 'body is not JSON';
    }
    record('/v1/models', response.status, shape, response.ok);
  } catch (error) {
    record('/v1/models', 'error', String(error), false);
  }

  try {
    const response = await timed(`${root}/props`);
    const text = await response.text();
    record('/props', response.status, text.slice(0, 300), response.ok);
  } catch (error) {
    record('/props', 'error', String(error), false);
  }

  try {
    const response = await timed(`${root}/tokenize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Hello world' }),
    });
    record(
      '/tokenize',
      response.status,
      response.ok ? 'tokenize endpoint available' : 'not available',
      response.ok,
    );
  } catch (error) {
    record('/tokenize', 'error', String(error), false);
  }

  let modelId = '';
  try {
    const response = await timed(`${v1}/models`);
    const parsed = (await response.json()) as { data?: Array<{ id?: string }> };
    modelId = parsed.data?.[0]?.id ?? '';
  } catch {
    // Ignore; recorded above.
  }

  if (modelId) {
    try {
      const response = await timed(`${v1}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: modelId,
          stream: true,
          messages: [{ role: 'user', content: 'Reply with the single word: probe' }],
        }),
      });
      if (!response.ok || !response.body) {
        record('streaming', response.status, 'streaming request failed', false);
      } else {
        const reader = response.body.getReader();
        let raw = '';
        const decoder = new TextDecoder();
        while (raw.length < 20_000) {
          const { done, value } = await reader.read();
          if (done) break;
          raw += decoder.decode(value, { stream: true });
        }
        await reader.cancel().catch(() => {});
        const lines = raw.split('\n').filter((line) => line.startsWith('data:'));
        const hasUsage = /"usage"/.test(raw);
        const hasReasoning = /"reasoning_content"/.test(raw);
        const hasDone = raw.includes('data: [DONE]');
        record(
          'SSE stream shape',
          response.status,
          `${lines.length} data lines; reasoning_content: ${hasReasoning}; usage chunk: ${hasUsage}; [DONE]: ${hasDone}; sample: ${(lines[1] ?? '').slice(0, 200)}`,
          true,
        );
      }
    } catch (error) {
      record('streaming', 'error', String(error), false);
    }

    try {
      const response = await timed(`${v1}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'definitely-not-a-real-model',
          stream: true,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      record('unknown model', response.status, (await response.text()).slice(0, 200), true);
    } catch (error) {
      record('unknown model', 'error', String(error), false);
    }

    try {
      const response = await timed(`${v1}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: modelId,
          stream: true,
          messages: [{ role: 'user', content: 'x '.repeat(200_000) }],
        }),
      });
      record('oversized prompt', response.status, (await response.text()).slice(0, 200), true);
    } catch (error) {
      record('oversized prompt', 'error', String(error), false);
    }
  }

  await writeNotes();
  process.stdout.write(`Wrote docs/provider-notes.md with ${observations.length} observations.\n`);
}

async function writeNotes(): Promise<void> {
  const lines = [
    '# Provider notes (llama.cpp / OpenAI-compatible)',
    '',
    'Generated by `npm run probe:provider`. Every entry was observed against a live server or is marked UNVERIFIED.',
    '',
    '| Probe | Result | Detail |',
    '|---|---|---|',
    ...observations.map(
      (item) =>
        `| ${item.label} | ${item.status}${item.verified ? '' : ' (UNVERIFIED)'} | ${item.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`,
    ),
    '',
    '## Assumptions used by ChatDS',
    '',
    '- `/v1/models` returns `{ data: [{ id }] }`; model ids are treated as opaque strings.',
    '- Streaming uses `text/event-stream` with `data: {choices:[{delta:{content,reasoning_content}}]}` chunks and a final `data: [DONE]`.',
    '- `reasoning_content` is kept separate from content. When a server does not emit it, reasoning simply stays empty.',
    '- Context length comes from `/v1/models` when it advertises `context_length` or from provider config (`contextTokens`), else `DEFAULT_CONTEXT_TOKENS`.',
    '- `stream_options.include_usage` is sent; servers that do not support it ignore it.',
    '- Images are sent as OpenAI-style content parts `{type:"image_url", image_url:{url:"data:<mime>;base64,..."}}`. A multimodal projector must be loaded in llama.cpp.',
    '- Provider error bodies are never surfaced to clients; only a normalized code and message are returned.',
    '',
    '## What the repository tests verify (deterministic mock provider)',
    '',
    '- Model discovery, streaming deltas, separate reasoning deltas, usage chunks, the `[DONE]` sentinel, and normalized error handling are covered by `tests/api.test.ts`, `tests/attachments.test.ts`, and `tests/admin.test.ts` against a mock OpenAI-compatible server (`server/testing/mockProvider.ts`).',
    '- Live llama.cpp behaviour (`/props`, `/tokenize`, router mode, multimodal projector) remains UNVERIFIED until `npm run probe:provider` runs with `LLAMA_BASE_URL` set.',
    '- The mock is not evidence that a real llama.cpp build emits `reasoning_content`; it only proves ChatDS handles it when present.',
    '',
  ];
  await fs.mkdir(path.resolve('docs'), { recursive: true });
  await fs.writeFile(path.resolve('docs/provider-notes.md'), `${lines.join('\n')}\n`, 'utf8');
}

probe().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
