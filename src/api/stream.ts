import type { GenerationStreamEvent } from '@shared/api';
import { api } from './endpoints';

export interface GenerationStreamHandlers {
  onEvent: (event: GenerationStreamEvent) => void;
  onOpen?: () => void;
  onError?: () => void;
}

export interface GenerationStream {
  close: () => void;
}

const EVENT_TYPES = [
  'snapshot',
  'state',
  'reasoning',
  'tool',
  'content',
  'terminal',
  'resync',
] as const;

function isStreamEvent(value: unknown): value is GenerationStreamEvent {
  if (!value || typeof value !== 'object' || !('type' in value)) return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' && (EVENT_TYPES as readonly string[]).includes(type);
}

/**
 * Observes one generation.
 *
 * Closing this connection is never cancellation: the generation is server-owned
 * and keeps running. EventSource reconnects and replays using Last-Event-ID on
 * transient errors; if the browser gives up entirely we open a fresh connection,
 * whose initial snapshot fully replaces local state (INV-20 friendly).
 */
export function subscribeGeneration(
  generationId: string,
  handlers: GenerationStreamHandlers,
): GenerationStream {
  const url = api.generationStreamUrl(generationId);
  let source: EventSource | null = null;
  let closed = false;
  let terminal = false;
  let timer: number | null = null;
  let attempts = 0;

  const handlePayload = (raw: string) => {
    if (closed || terminal) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isStreamEvent(parsed)) return;
    handlers.onEvent(parsed);
    if (parsed.type === 'terminal') {
      terminal = true;
      source?.close();
    }
  };

  const scheduleReconnect = () => {
    if (closed || terminal || timer !== null) return;
    attempts = Math.min(attempts + 1, 5);
    const delay = Math.min(10_000, 1000 * 2 ** attempts);
    timer = window.setTimeout(() => {
      timer = null;
      if (!closed && !terminal) connect();
    }, delay);
  };

  const connect = () => {
    if (closed || terminal) return;
    source?.close();

    try {
      const es = new EventSource(url);
      source = es;

      es.onopen = () => {
        attempts = 0;
        if (!closed && !terminal) handlers.onOpen?.();
      };

      const listener = (event: MessageEvent<string>) => handlePayload(event.data);
      for (const type of EVENT_TYPES) {
        es.addEventListener(type, listener as EventListener);
      }
      es.onmessage = listener;

      es.onerror = () => {
        if (closed || terminal) return;
        handlers.onError?.();
        if (es.readyState === EventSource.CLOSED) {
          scheduleReconnect();
        }
      };
    } catch {
      handlers.onError?.();
      scheduleReconnect();
    }
  };

  connect();

  return {
    close: () => {
      closed = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      source?.close();
      source = null;
    },
  };
}
