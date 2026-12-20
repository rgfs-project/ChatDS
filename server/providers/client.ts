import type { IncomingMessage } from 'node:http';
import { AppError } from '../errors.js';
import type { Logger } from '../logger.js';
import { openValidated } from '../net/openValidated.js';
import { resolveEndpoint, type UrlPolicy } from './ssrf.js';

export interface ProviderSettings {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string | null;
  timeoutMs: number;
  contextTokens: number | null;
  capabilities: { vision: boolean; reasoning: boolean };
}

export type ContentPart =
  { type: 'text'; text: string } | { type: 'image'; mediaType: string; dataBase64: string };

export interface ProviderToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** One tool as the provider needs it: a name, what it does, and its JSON schema. */
export interface ToolSpecWire {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  /** null on an assistant turn that only carries tool calls. */
  content: string | ContentPart[] | null;
  toolCalls?: ProviderToolCall[];
  toolCallId?: string;
}

export interface ModelInfo {
  id: string;
  name: string | null;
  contextTokens: number | null;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSpecWire[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  onContent?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}

export interface ChatResult {
  finishReason: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  toolCalls: ProviderToolCall[];
}

export class ProviderCancelledError extends Error {
  constructor() {
    super('Generation cancelled');
    this.name = 'ProviderCancelledError';
  }
}

const MAX_ERROR_SAMPLE = 4096;

function mapHttpStatus(status: number, sample: string): AppError {
  if (status === 400 && /model/i.test(sample)) {
    return new AppError('MODEL_NOT_FOUND', 'The provider does not recognise that model');
  }
  if (status === 401 || status === 403) {
    return new AppError('PROVIDER_ERROR', 'The provider rejected the credentials');
  }
  if (status === 404) {
    return new AppError('PROVIDER_ERROR', 'The provider endpoint was not found');
  }
  if (status === 413) {
    return new AppError('CONTEXT_TOO_LARGE', 'The provider rejected the prompt as too large');
  }
  if (status === 429 || status >= 500) {
    return new AppError('PROVIDER_UNAVAILABLE', 'The provider is unavailable');
  }
  return new AppError('PROVIDER_ERROR', `The provider returned an error (HTTP ${status})`);
}

function joinUrl(baseUrl: string, suffix: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const withVersion = /\/v1$/i.test(base) ? base : `${base}/v1`;
  return `${withVersion}${suffix}`;
}

function wireMessage(message: ChatMessage): Record<string, unknown> {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content ?? '' };
  }
  if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
    return {
      role: 'assistant',
      content: typeof message.content === 'string' ? message.content : '',
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments },
      })),
    };
  }
  return { role: message.role, content: message.content };
}

/**
 * OpenAI-compatible provider client.
 *
 * Every outbound request re-validates the endpoint and pins the socket lookup
 * to the checked address, so DNS rebinding cannot redirect a request. Redirects
 * are never followed. Upstream bodies are never surfaced to callers.
 */
export class ProviderHttpClient {
  constructor(
    private readonly settings: ProviderSettings,
    private readonly policy: UrlPolicy,
    private readonly maxResponseBytes: number,
    private readonly logger: Logger,
    private readonly resolver?: Parameters<typeof resolveEndpoint>[2],
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': 'ChatDS/1.0',
      ...extra,
    };
    if (this.settings.apiKey) headers['authorization'] = `Bearer ${this.settings.apiKey}`;
    return headers;
  }

  private async open(
    rawUrl: string,
    options: {
      method: 'GET' | 'POST';
      headers: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ): Promise<{ response: IncomingMessage; cancel: () => void }> {
    const { cancel, response } = await openValidated(
      rawUrl,
      this.policy,
      {
        method: options.method,
        headers: options.headers,
        body: options.body,
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? this.settings.timeoutMs,
        unavailableMessage: 'The provider is unreachable',
        timeoutMessage: 'The provider timed out',
        cancelledError: () => new ProviderCancelledError(),
      },
      this.resolver,
    );
    return { response, cancel };
  }

  private async readBody(response: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > this.maxResponseBytes) {
          response.destroy();
          reject(new AppError('PROVIDER_ERROR', 'The provider response was too large'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      response.on('error', () =>
        reject(new AppError('PROVIDER_UNAVAILABLE', 'The provider connection failed')),
      );
    });
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const url = joinUrl(this.settings.baseUrl, '/models');
    const { response } = await this.open(url, {
      method: 'GET',
      headers: this.headers(),
      signal,
      timeoutMs: Math.min(this.settings.timeoutMs, 30_000),
    });
    const body = await this.readBody(response);
    if (response.statusCode !== 200) {
      throw mapHttpStatus(response.statusCode ?? 0, body.slice(0, MAX_ERROR_SAMPLE));
    }
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      throw new AppError('PROVIDER_ERROR', 'The provider returned an invalid model list');
    }
    return parseModelList(payload);
  }

  async streamChat(request: ChatRequest): Promise<ChatResult> {
    const url = joinUrl(this.settings.baseUrl, '/chat/completions');
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    request.signal?.addEventListener('abort', abort, { once: true });

    const body = JSON.stringify({
      model: request.model,
      messages: request.messages.map(wireMessage),
      stream: true,
      stream_options: { include_usage: true },
      ...(request.tools && request.tools.length > 0
        ? {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
          }
        : {}),
      ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    });

    try {
      const { response, cancel } = await this.open(url, {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json', accept: 'text/event-stream' }),
        body,
        signal: controller.signal,
      });

      if (response.statusCode !== 200) {
        const sample = await this.readBody(response).catch(() => '');
        throw mapHttpStatus(response.statusCode ?? 0, sample.slice(0, MAX_ERROR_SAMPLE));
      }

      return await this.consumeStream(response, request, cancel);
    } catch (error) {
      if (error instanceof ProviderCancelledError) throw error;
      if (request.signal?.aborted) throw new ProviderCancelledError();
      throw error;
    } finally {
      request.signal?.removeEventListener('abort', abort);
    }
  }

  private async consumeStream(
    response: IncomingMessage,
    request: ChatRequest,
    cancel: () => void,
  ): Promise<ChatResult> {
    return new Promise<ChatResult>((resolve, reject) => {
      let buffer = '';
      let totalBytes = 0;
      let finishReason: string | null = null;
      let promptTokens: number | null = null;
      let completionTokens: number | null = null;
      let done = false;
      let settled = false;
      const partial = new Map<number, { id: string; name: string; arguments: string }>();

      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cancel();
        if (error) reject(error);
        else
          resolve({
            finishReason,
            promptTokens,
            completionTokens,
            toolCalls: [...partial.entries()]
              .sort((a, b) => a[0] - b[0])
              .map(([index, call]) => ({
                id: call.id.length > 0 ? call.id : `call_${index}`,
                name: call.name,
                arguments: call.arguments,
              }))
              .filter((call) => call.name.length > 0),
          });
      };

      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        totalBytes += Buffer.byteLength(chunk);
        if (totalBytes > this.maxResponseBytes) {
          finish(new AppError('PROVIDER_ERROR', 'The provider response was too large'));
          return;
        }
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data:')) {
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') {
              done = true;
              finish();
              return;
            }
            if (payload.length > 0) {
              try {
                const chunkValue = JSON.parse(payload) as ChatCompletionChunk;
                const choice = chunkValue.choices?.[0];
                const delta = choice?.delta;
                const reasoning = delta?.reasoning_content ?? delta?.reasoning;
                if (typeof reasoning === 'string' && reasoning.length > 0) {
                  request.onReasoning?.(reasoning);
                }
                if (typeof delta?.content === 'string' && delta.content.length > 0) {
                  request.onContent?.(delta.content);
                }
                for (const call of delta?.tool_calls ?? []) {
                  const index = typeof call.index === 'number' ? call.index : partial.size;
                  const existing = partial.get(index) ?? { id: '', name: '', arguments: '' };
                  if (typeof call.id === 'string' && call.id.length > 0) existing.id = call.id;
                  const fn = call.function;
                  if (fn) {
                    if (typeof fn.name === 'string' && fn.name.length > 0) existing.name = fn.name;
                    if (typeof fn.arguments === 'string') existing.arguments += fn.arguments;
                  }
                  partial.set(index, existing);
                }
                if (choice?.finish_reason) finishReason = choice.finish_reason;
                if (chunkValue.usage) {
                  if (typeof chunkValue.usage.prompt_tokens === 'number') {
                    promptTokens = chunkValue.usage.prompt_tokens;
                  }
                  if (typeof chunkValue.usage.completion_tokens === 'number') {
                    completionTokens = chunkValue.usage.completion_tokens;
                  }
                }
              } catch {
                this.logger.warn('ignoring malformed provider stream chunk', {
                  providerId: this.settings.id,
                });
              }
            }
          }
          newline = buffer.indexOf('\n');
        }
      });

      response.on('end', () => {
        if (!done && finishReason === null) {
          finish();
          return;
        }
        finish();
      });

      response.on('error', () => {
        finish(new AppError('PROVIDER_UNAVAILABLE', 'The provider stream was interrupted'));
      });

      response.on('aborted', () => {
        finish(new AppError('PROVIDER_UNAVAILABLE', 'The provider stream was interrupted'));
      });
    });
  }
}

interface ChatCompletionChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string | null;
        function?: { name?: string | null; arguments?: string | null } | null;
      }> | null;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

export function parseModelList(payload: unknown): ModelInfo[] {
  if (typeof payload !== 'object' || payload === null) {
    throw new AppError('PROVIDER_ERROR', 'The provider returned an unexpected model list');
  }
  const candidates: unknown = Array.isArray(payload)
    ? payload
    : ((payload as { data?: unknown }).data ?? (payload as { models?: unknown }).models);
  if (!Array.isArray(candidates)) {
    throw new AppError('PROVIDER_ERROR', 'The provider returned an unexpected model list');
  }
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates.slice(0, 5000)) {
    if (typeof candidate === 'string') {
      if (candidate.length > 0 && !seen.has(candidate)) {
        seen.add(candidate);
        models.push({ id: candidate, name: null, contextTokens: null });
      }
      continue;
    }
    if (typeof candidate !== 'object' || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    const id =
      typeof record['id'] === 'string'
        ? record['id']
        : typeof record['name'] === 'string'
          ? record['name']
          : null;
    if (!id || id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    const contextTokens =
      typeof record['context_length'] === 'number'
        ? record['context_length']
        : typeof record['contextTokens'] === 'number'
          ? record['contextTokens']
          : null;
    models.push({
      id,
      name: typeof record['name'] === 'string' ? record['name'] : null,
      contextTokens,
    });
  }
  return models;
}
