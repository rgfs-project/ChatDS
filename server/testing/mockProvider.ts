import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockProviderOptions {
  models?: string[];
  content?: string;
  reasoning?: string;
  chunkDelayMs?: number;
  failStatus?: number;
  failBody?: string;
  hangForever?: boolean;
  invalidJson?: boolean;
  requireApiKey?: string | null;
  includeUsage?: boolean;
  contextLength?: number;
  /**
   * Scripted tool calls: while the request still has no tool result, the mock
   * answers with these calls instead of text, then answers normally once it is
   * given the results. That is the whole shape of a tool round trip.
   */
  toolCalls?: Array<{ name: string; arguments: string }>;
  /** When set, the calls only fire for a user message that contains this text. */
  toolCallsTrigger?: string;
}

export interface MockRequestLog {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}

export interface MockProvider {
  url: string;
  port: number;
  requests: MockRequestLog[];
  setOptions: (options: MockProviderOptions) => void;
  close: () => Promise<void>;
}

const DEFAULT_MODELS = ['mock-model', 'mock-reasoner'];

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export async function startMockProvider(initial: MockProviderOptions = {}): Promise<MockProvider> {
  let options: MockProviderOptions = { ...initial };
  const requests: MockRequestLog[] = [];
  const sockets = new Set<import('node:net').Socket>();

  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body: unknown = null;
      if (rawBody.length > 0) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = rawBody;
        }
      }
      requests.push({
        method: request.method ?? 'GET',
        path: request.url ?? '/',
        authorization: request.headers.authorization ?? null,
        body,
      });

      if (options.requireApiKey) {
        if (request.headers.authorization !== `Bearer ${options.requireApiKey}`) {
          response.writeHead(401, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: 'invalid api key' } }));
          return;
        }
      }

      const pathname = (request.url ?? '/').split('?')[0];
      if (pathname === '/v1/models' || pathname === '/models') {
        const models = options.models ?? DEFAULT_MODELS;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            object: 'list',
            data: models.map((id) => ({
              id,
              object: 'model',
              owned_by: 'mock',
              context_length: options.contextLength ?? 4096,
            })),
          }),
        );
        return;
      }

      if (pathname === '/props') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ n_ctx: options.contextLength ?? 4096 }));
        return;
      }

      if (pathname !== '/v1/chat/completions' && pathname !== '/chat/completions') {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'not found' } }));
        return;
      }

      if (options.failStatus) {
        response.writeHead(options.failStatus, { 'content-type': 'application/json' });
        response.end(
          options.failBody ?? JSON.stringify({ error: { message: 'upstream failure' } }),
        );
        return;
      }

      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });

      if (options.hangForever) {
        return;
      }

      const content = options.content ?? 'Hello from the mock provider.';
      const reasoning = options.reasoning ?? '';
      const delay = options.chunkDelayMs ?? 0;
      const model = (body as { model?: string } | null)?.model ?? 'mock-model';

      const write = (payload: unknown): void => {
        if (!response.writableEnded) response.write(sseChunk(payload));
      };

      const alreadyAnswered =
        Array.isArray((body as { messages?: Array<{ role?: string }> } | null)?.messages) &&
        ((body as { messages: Array<{ role?: string }> }).messages ?? []).some(
          (message) => message.role === 'tool',
        );
      const lastUserMessage = (
        (body as { messages?: Array<{ role?: string; content?: unknown }> })?.messages ?? []
      )
        .filter((message) => message.role === 'user')
        .at(-1);
      const lastUserText =
        typeof lastUserMessage?.content === 'string' ? lastUserMessage.content : '';
      const triggered =
        options.toolCallsTrigger === undefined || lastUserText.includes(options.toolCallsTrigger);
      const scripted = alreadyAnswered || !triggered ? [] : (options.toolCalls ?? []);
      if (scripted.length > 0) {
        scripted.forEach((call, callIndex) => {
          write({
            id: 'mock-completion',
            object: 'chat.completion.chunk',
            model,
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    {
                      index: callIndex,
                      id: `call_${callIndex}`,
                      type: 'function',
                      function: { name: call.name, arguments: call.arguments },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          });
        });
        write({
          id: 'mock-completion',
          object: 'chat.completion.chunk',
          model,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        });
        response.write('data: [DONE]\n\n');
        response.end();
        return;
      }

      const parts: Array<{ content?: string; reasoning_content?: string }> = [];
      for (const word of reasoning.split(' ')) {
        if (word.length > 0) parts.push({ reasoning_content: `${word} ` });
      }
      for (const word of content.split(' ')) {
        if (word.length > 0) parts.push({ content: `${word} ` });
      }

      let index = 0;
      const step = (): void => {
        if (response.writableEnded) return;
        if (index < parts.length) {
          const delta = parts[index] as { content?: string; reasoning_content?: string };
          write({
            id: 'mock-completion',
            object: 'chat.completion.chunk',
            model,
            choices: [{ index: 0, delta, finish_reason: null }],
          });
          index += 1;
          setTimeout(step, delay);
          return;
        }
        if (options.includeUsage !== false) {
          write({
            id: 'mock-completion',
            object: 'chat.completion.chunk',
            model,
            choices: [],
            usage: { prompt_tokens: 12, completion_tokens: parts.length },
          });
        }
        write({
          id: 'mock-completion',
          object: 'chat.completion.chunk',
          model,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        });
        if (!options.invalidJson) response.write('data: [DONE]\n\n');
        response.end();
      };
      setTimeout(step, delay);
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    port: address.port,
    requests,
    setOptions: (next) => {
      options = { ...next };
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
