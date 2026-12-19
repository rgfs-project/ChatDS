import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { AppError } from '../errors.js';
import type { Logger } from '../logger.js';
import { resolveEndpoint, type ResolvedEndpoint, type UrlPolicy } from './ssrf.js';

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

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ModelInfo {
  id: string;
  name: string | null;
  contextTokens: number | null;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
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
  ): Promise<{ response: IncomingMessage; endpoint: ResolvedEndpoint; cancel: () => void }> {
    const endpoint = await resolveEndpoint(rawUrl, this.policy, this.resolver);
    const module = endpoint.url.protocol === 'https:' ? https : http;
    const timeoutMs = options.timeoutMs ?? this.settings.timeoutMs;

    return new Promise((resolve, reject) => {
      let settled = false;
      let timedOut = false;
      let callerAborted = false;

      const request = module.request(
        {
          protocol: endpoint.url.protocol,
          hostname: endpoint.url.hostname,
          port: endpoint.url.port || (endpoint.url.protocol === 'https:' ? 443 : 80),
          path: `${endpoint.url.pathname}${endpoint.url.search}`,
          method: options.method,
          headers: { host: endpoint.url.host, ...options.headers },
          // Pin the connection to the address that passed SSRF validation.
          lookup: ((_hostname: string, _opts: unknown, callback: (...args: unknown[]) => void) => {
            callback(null, endpoint.address, endpoint.family);
          }) as unknown as import('node:net').LookupFunction,
          agent: false,
        },
        (response) => {
          if (settled) {
            response.resume();
            return;
          }
          settled = true;
          cleanup();
          resolve({ response, endpoint, cancel: () => request.destroy() });
        },
      );

      const timer = setTimeout(() => {
        timedOut = true;
        request.destroy();
      }, timeoutMs);

      const onAbort = (): void => {
        callerAborted = true;
        request.destroy();
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });

      const cleanup = (): void => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
      };

      request.on('error', (error) => {
        cleanup();
        if (settled) return;
        settled = true;
        if (callerAborted) return reject(new ProviderCancelledError());
        if (timedOut) return reject(new AppError('PROVIDER_TIMEOUT', 'The provider timed out'));
        if ((error as NodeJS.ErrnoException).code === 'ENOTFOUND') {
          return reject(new AppError('PROVIDER_UNAVAILABLE', 'The provider host was not found'));
        }
        return reject(new AppError('PROVIDER_UNAVAILABLE', 'The provider is unreachable'));
      });

      request.on('timeout', () => {
        timedOut = true;
        request.destroy();
      });

      if (options.body !== undefined) request.write(options.body);
      request.end();
    });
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
      messages: request.messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      stream: true,
      stream_options: { include_usage: true },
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

      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cancel();
        if (error) reject(error);
        else resolve({ finishReason, promptTokens, completionTokens });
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
