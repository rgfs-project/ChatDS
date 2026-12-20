import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import type { ReactNode } from 'react';
import type {
  AttachmentDto,
  ConversationDto,
  GenerationSnapshotDto,
  GenerationState,
  GenerationStreamEvent,
  MessageDto,
  MessageStatus,
} from '@shared/api';
import { ApiError, asApiError, isAbortError, isStaleError } from '../api/client';
import { api } from '../api/endpoints';
import { subscribeGeneration } from '../api/stream';
import type { GenerationStream } from '../api/stream';
import { attachmentRefFromDto } from '../lib/attachments';
import { clearDraft, moveDraft, NEW_CONVERSATION_KEY, saveDraft } from '../lib/drafts';
import { errorMessage, isUnauthenticated } from '../lib/errors';
import { thinkingDuration } from '../lib/thought';
import { useAuth } from './auth';
import { useConversations } from './conversations';
import { useModels } from './models';
import { useToast } from './toast';

/* --------------------------------- types ---------------------------------- */

export interface ChatMessage extends MessageDto {
  /** Stable React key; survives the temporary-id to server-id reconciliation. */
  clientKey: string;
  streaming?: boolean;
  optimistic?: boolean;
  localOnly?: boolean;
  generationError?: string | null;
  thoughtMs?: number | null;
}

export interface GenerationView {
  id: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  state: GenerationState;
  startedAt: string;
  finishedAt: string | null;
  error: { code: string; message: string } | null;
  status: MessageStatus | null;
}

export interface TurnAnchor {
  clientKey: string;
  messageId: string;
  nonce: number;
}

export interface LastSent {
  conversationId: string;
  nonce: number;
}

export type StreamStatus = 'idle' | 'connecting' | 'open' | 'reconnecting';

export interface SendMessageInput {
  content: string;
  attachmentIds: string[];
  attachments: AttachmentDto[];
  providerId: string;
  modelId: string;
}

export interface ChatState {
  conversationId: string | null;
  conversation: ConversationDto | null;
  messages: ChatMessage[];
  loadStatus: 'idle' | 'loading' | 'success' | 'error';
  error: ApiError | null;
  malformed: boolean;
  generation: GenerationView | null;
  lastTerminalGenerationId: string | null;
  sending: boolean;
  sendError: ApiError | null;
  streamStatus: StreamStatus;
  turn: TurnAnchor | null;
  lastSent: LastSent | null;
  announcement: string | null;
  announcementId: number;
}

interface ChatContextValue extends ChatState {
  openConversation: (id: string) => void;
  clearConversation: () => void;
  reloadConversation: () => void;
  sendMessage: (input: SendMessageInput) => Promise<void>;
  regenerateLast: () => Promise<void>;
  editLast: (content: string) => Promise<void>;
  stopGeneration: () => Promise<void>;
  dismissSendError: () => void;
}

/* -------------------------------- helpers --------------------------------- */

const OPEN_CONVERSATION_KEY = 'chatds.openConversation';

function storedConversationId(): string | null {
  try {
    return window.localStorage.getItem(OPEN_CONVERSATION_KEY);
  } catch {
    return null;
  }
}

/* Restore the open conversation before the first paint, so a reload lands on
   the conversation instead of flashing the welcome view while the list loads. */
function createInitialState(): ChatState {
  const stored = storedConversationId();
  if (!stored) return INITIAL_STATE;
  return { ...INITIAL_STATE, conversationId: stored, loadStatus: 'loading' };
}

export const INITIAL_STATE: ChatState = {
  conversationId: null,
  conversation: null,
  messages: [],
  loadStatus: 'idle',
  error: null,
  malformed: false,
  generation: null,
  lastTerminalGenerationId: null,
  sending: false,
  sendError: null,
  streamStatus: 'idle',
  turn: null,
  lastSent: null,
  announcement: null,
  announcementId: 0,
};

function isTerminal(state: GenerationState): boolean {
  return (
    state === 'completed' ||
    state === 'cancelled' ||
    state === 'failed' ||
    state === 'timed_out' ||
    state === 'interrupted'
  );
}

function finalAnnouncement(state: GenerationState): string {
  if (state === 'completed') return 'Response complete.';
  if (state === 'cancelled') return 'Response cancelled.';
  return 'Response failed.';
}

function withAnnouncement(state: ChatState, text: string): ChatState {
  return { ...state, announcement: text, announcementId: state.announcementId + 1 };
}

function toChatMessage(message: MessageDto): ChatMessage {
  return {
    ...message,
    clientKey: message.id,
    streaming: false,
    optimistic: false,
    localOnly: false,
    generationError: null,
    thoughtMs: null,
  };
}

function mergeServerMessages(state: ChatState, conversation: ConversationDto): ChatMessage[] {
  const previousById = new Map(state.messages.map((message) => [message.id, message]));
  const server = conversation.messages.map((message) => {
    const next = toChatMessage(message);
    const previous = previousById.get(message.id);
    if (!previous) return next;
    return {
      ...next,
      thoughtMs: previous.thoughtMs ?? null,
      generationError: previous.generationError ?? null,
    };
  });
  const serverIds = new Set(server.map((message) => message.id));
  const extras = state.messages.filter(
    (message) => (message.optimistic || message.localOnly) && !serverIds.has(message.id),
  );
  return [...server, ...extras];
}

function toGenerationView(snapshot: GenerationSnapshotDto): GenerationView {
  return {
    id: snapshot.id,
    conversationId: snapshot.conversationId,
    userMessageId: snapshot.userMessageId,
    assistantMessageId: snapshot.assistantMessageId,
    state: snapshot.state,
    startedAt: snapshot.startedAt,
    finishedAt: snapshot.finishedAt,
    error: snapshot.error,
    status: snapshot.status,
  };
}

function assistantFromSnapshot(snapshot: GenerationSnapshotDto, now = Date.now()): ChatMessage {
  const hasReasoning = Boolean(snapshot.reasoning);
  const hasAnswer = Boolean(snapshot.content);
  return {
    id: snapshot.assistantMessageId,
    clientKey: snapshot.assistantMessageId,
    role: 'assistant',
    content: snapshot.content,
    reasoning: snapshot.reasoning || null,
    status: snapshot.status,
    provider: null,
    model: null,
    attachments: [],
    tools: snapshot.tools,
    streaming: !isTerminal(snapshot.state),
    optimistic: false,
    localOnly: true,
    generationError: snapshot.error?.message ?? null,
    thoughtMs:
      hasReasoning && hasAnswer
        ? thinkingDuration(snapshot.startedAt, snapshot.finishedAt, now)
        : null,
  };
}

function streamingAssistant(assistantMessageId: string): ChatMessage {
  return {
    id: assistantMessageId,
    clientKey: assistantMessageId,
    role: 'assistant',
    content: '',
    reasoning: null,
    status: null,
    provider: null,
    model: null,
    attachments: [],
    tools: [],
    streaming: true,
    optimistic: false,
    localOnly: true,
    generationError: null,
    thoughtMs: null,
  };
}

function upsertMessage(messages: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const index = messages.findIndex(
    (item) => item.id === message.id || item.clientKey === message.clientKey,
  );
  if (index === -1) return [...messages, message];
  const next = [...messages];
  next[index] = { ...messages[index], ...message };
  return next;
}

/* -------------------------------- reducer --------------------------------- */

export type ChatAction =
  | { type: 'open'; id: string | null }
  | { type: 'adopt'; conversation: ConversationDto }
  | { type: 'loadStart'; id: string }
  | { type: 'loadSuccess'; conversation: ConversationDto }
  | { type: 'loadError'; id: string; error: ApiError }
  | { type: 'sendStart'; message: ChatMessage }
  | { type: 'sendReconcile'; conversationId: string; clientKey: string; userMessageId: string }
  | { type: 'sendFail'; clientKey: string; error: ApiError }
  | { type: 'rewind'; content: string | null }
  | {
      type: 'generationStart';
      generation: GenerationView;
      assistant: ChatMessage;
      announce: boolean;
    }
  | { type: 'generationPending'; conversationId: string; generationId: string; startedAt: string }
  | { type: 'generationMissing' }
  | { type: 'streamStatus'; status: StreamStatus }
  | { type: 'snapshot'; snapshot: GenerationSnapshotDto; now: number }
  | { type: 'generationState'; generationId: string; state: GenerationState }
  | { type: 'reasoning'; generationId: string; delta: string }
  | {
      type: 'tool';
      generationId: string;
      tool: string;
      label: string;
      status: 'ok' | 'error';
    }
  | { type: 'content'; generationId: string; delta: string; thoughtMs: number | null }
  | { type: 'terminal'; snapshot: GenerationSnapshotDto; now: number }
  | { type: 'refreshSuccess'; conversation: ConversationDto }
  | { type: 'announce'; text: string }
  | { type: 'dismissSendError' }
  | { type: 'logout' };

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'open': {
      // Opening the conversation already open must change nothing. It used to
      // empty the transcript, so any reload of the same conversation — an auth
      // epoch, a retry, a re-open from the sidebar — blanked the messages for
      // as long as the fetch took, mid-answer included.
      if (action.id === state.conversationId) return state;
      if (action.id === null) {
        return {
          ...state,
          conversationId: null,
          conversation: null,
          messages: [],
          loadStatus: 'idle',
          error: null,
          malformed: false,
          generation: null,
          lastTerminalGenerationId: null,
          sending: false,
          sendError: null,
          streamStatus: 'idle',
          turn: null,
          lastSent: null,
        };
      }
      return {
        ...state,
        conversationId: action.id,
        conversation: null,
        messages: [],
        loadStatus: 'loading',
        error: null,
        malformed: false,
        generation: null,
        lastTerminalGenerationId: null,
        sending: false,
        sendError: null,
        streamStatus: 'idle',
        turn: null,
        lastSent: null,
      };
    }
    case 'adopt': {
      return {
        ...state,
        conversationId: action.conversation.id,
        conversation: action.conversation,
        messages: action.conversation.messages.map(toChatMessage),
        loadStatus: 'success',
        error: null,
        malformed: action.conversation.malformed,
        generation: null,
        lastTerminalGenerationId: null,
        sending: false,
        sendError: null,
        streamStatus: 'idle',
        turn: null,
        lastSent: null,
      };
    }
    case 'loadStart': {
      if (state.conversationId !== action.id) return state;
      return { ...state, loadStatus: 'loading', error: null, malformed: false };
    }
    case 'loadSuccess': {
      if (state.conversationId !== action.conversation.id) return state;
      return {
        ...state,
        conversation: action.conversation,
        messages: mergeServerMessages(state, action.conversation),
        loadStatus: 'success',
        error: null,
        malformed: action.conversation.malformed,
      };
    }
    case 'loadError': {
      if (state.conversationId !== action.id) return state;
      const malformed = action.error.code === 'CONVERSATION_MALFORMED';
      return {
        ...state,
        loadStatus: 'error',
        error: action.error,
        malformed,
        conversation: null,
        messages: malformed ? [] : state.messages,
        generation: null,
        streamStatus: 'idle',
      };
    }
    case 'sendStart': {
      return {
        ...state,
        messages: [...state.messages, action.message],
        sending: true,
        sendError: null,
        turn: {
          clientKey: action.message.clientKey,
          messageId: action.message.id,
          nonce: (state.turn?.nonce ?? 0) + 1,
        },
      };
    }
    case 'sendReconcile': {
      if (state.conversationId !== action.conversationId) return state;
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.clientKey === action.clientKey
            ? {
                ...message,
                id: action.userMessageId,
                optimistic: false,
                localOnly: true,
              }
            : message,
        ),
        sending: false,
        lastSent: {
          conversationId: action.conversationId,
          nonce: (state.lastSent?.nonce ?? 0) + 1,
        },
      };
    }
    case 'sendFail': {
      return {
        ...state,
        messages: state.messages.filter((message) => message.clientKey !== action.clientKey),
        sending: false,
        sendError: action.error,
        turn: null,
      };
    }
    case 'rewind': {
      const lastUser = state.messages.findLastIndex((message) => message.role === 'user');
      if (lastUser < 0) return state;
      return {
        ...state,
        messages: state.messages
          .slice(0, lastUser + 1)
          .map((message, index) =>
            index === lastUser && action.content !== null
              ? { ...message, content: action.content }
              : message,
          ),
        generation: null,
        lastTerminalGenerationId: null,
        sending: false,
        sendError: null,
        streamStatus: 'idle',
        lastSent: null,
        announcement: null,
      };
    }
    case 'generationStart': {
      if (state.conversationId !== action.generation.conversationId) return state;
      const alreadyStarted = state.generation?.id === action.generation.id;
      const next: ChatState = {
        ...state,
        conversationId: action.generation.conversationId,
        generation: action.generation,
        lastTerminalGenerationId: null,
        messages: upsertMessage(state.messages, action.assistant),
        sending: false,
        streamStatus: alreadyStarted ? state.streamStatus : 'connecting',
      };
      return action.announce && !alreadyStarted
        ? withAnnouncement(next, 'Assistant is responding')
        : next;
    }
    case 'generationPending': {
      if (state.conversationId !== action.conversationId) return state;
      if (state.generation?.id === action.generationId) return state;
      const next: ChatState = {
        ...state,
        generation: {
          id: action.generationId,
          conversationId: action.conversationId,
          userMessageId: '',
          assistantMessageId: '',
          state: 'pending',
          startedAt: action.startedAt,
          finishedAt: null,
          error: null,
          status: null,
        },
        lastTerminalGenerationId: null,
        sending: false,
        streamStatus: 'connecting',
      };
      return withAnnouncement(next, 'Assistant is responding');
    }
    case 'generationMissing': {
      return { ...state, generation: null, sending: false, streamStatus: 'idle' };
    }
    case 'streamStatus': {
      return { ...state, streamStatus: action.status };
    }
    case 'snapshot': {
      const snapshot = action.snapshot;
      if (state.conversationId !== snapshot.conversationId) return state;
      if (state.generation && state.generation.id !== snapshot.id) return state;
      const terminal = isTerminal(snapshot.state);
      const existing = state.messages.find((message) => message.id === snapshot.assistantMessageId);
      const assistant: ChatMessage = {
        ...assistantFromSnapshot(snapshot, action.now),
        clientKey: existing?.clientKey ?? snapshot.assistantMessageId,
        thoughtMs:
          existing?.thoughtMs ?? assistantFromSnapshot(snapshot, action.now).thoughtMs ?? null,
        generationError: snapshot.error?.message ?? null,
      };
      const next: ChatState = {
        ...state,
        generation: terminal ? null : toGenerationView(snapshot),
        lastTerminalGenerationId: terminal ? snapshot.id : null,
        messages: upsertMessage(state.messages, assistant),
        sending: false,
        streamStatus: terminal ? 'idle' : state.streamStatus,
      };
      return terminal ? withAnnouncement(next, finalAnnouncement(snapshot.state)) : next;
    }
    case 'generationState': {
      if (!state.generation || state.generation.id !== action.generationId) return state;
      return {
        ...state,
        generation: { ...state.generation, state: action.state },
      };
    }
    case 'reasoning': {
      const generation = state.generation;
      if (!generation || generation.id !== action.generationId) return state;
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === generation.assistantMessageId
            ? {
                ...message,
                reasoning: `${message.reasoning ?? ''}${action.delta}`,
                streaming: true,
              }
            : message,
        ),
      };
    }
    case 'tool': {
      const generation = state.generation;
      if (!generation || generation.id !== action.generationId) return state;
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === generation.assistantMessageId
            ? {
                ...message,
                tools: [
                  ...message.tools,
                  { name: action.tool, label: action.label, status: action.status },
                ],
                streaming: true,
              }
            : message,
        ),
      };
    }
    case 'content': {
      const generation = state.generation;
      if (!generation || generation.id !== action.generationId) return state;
      return {
        ...state,
        messages: state.messages.map((message) => {
          if (message.id !== generation.assistantMessageId) return message;
          const firstAnswer = message.content.length === 0;
          const hasReasoning = Boolean(message.reasoning);
          return {
            ...message,
            content: `${message.content}${action.delta}`,
            streaming: true,
            thoughtMs:
              firstAnswer && hasReasoning && action.thoughtMs !== null
                ? action.thoughtMs
                : message.thoughtMs,
          };
        }),
      };
    }
    case 'terminal': {
      const snapshot = action.snapshot;
      if (state.conversationId !== snapshot.conversationId) return state;
      if (state.lastTerminalGenerationId === snapshot.id) return state;
      const existing = state.messages.find((message) => message.id === snapshot.assistantMessageId);
      const assistant: ChatMessage = {
        ...assistantFromSnapshot(snapshot, action.now),
        clientKey: existing?.clientKey ?? snapshot.assistantMessageId,
        thoughtMs:
          existing?.thoughtMs ?? assistantFromSnapshot(snapshot, action.now).thoughtMs ?? null,
      };
      const next: ChatState = {
        ...state,
        generation: null,
        lastTerminalGenerationId: snapshot.id,
        messages: upsertMessage(state.messages, assistant),
        sending: false,
        streamStatus: 'idle',
      };
      return withAnnouncement(next, finalAnnouncement(snapshot.state));
    }
    case 'refreshSuccess': {
      if (state.conversationId !== action.conversation.id) return state;
      return {
        ...state,
        conversation: action.conversation,
        messages: mergeServerMessages(state, action.conversation),
        loadStatus: 'success',
        error: null,
      };
    }
    case 'announce': {
      return withAnnouncement(state, action.text);
    }
    case 'dismissSendError': {
      return { ...state, sendError: null };
    }
    case 'logout': {
      return {
        ...state,
        conversation: null,
        messages: [],
        loadStatus: 'idle',
        error: null,
        malformed: false,
        generation: null,
        lastTerminalGenerationId: null,
        sending: false,
        sendError: null,
        streamStatus: 'idle',
        turn: null,
        lastSent: null,
        announcement: null,
      };
    }
    default:
      return state;
  }
}

/* -------------------------------- provider -------------------------------- */

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const conversations = useConversations();
  const models = useModels();
  const toast = useToast();
  const [state, dispatch] = useReducer(chatReducer, undefined, createInitialState);

  const stateRef = useRef(state);
  stateRef.current = state;
  const streamRef = useRef<{ generationId: string; stream: GenerationStream } | null>(null);
  const finalizedRef = useRef(new Set<string>());
  const lastRevalidateRef = useRef(0);

  const refreshConversations = conversations.refresh;
  const revalidateSession = auth.revalidateSession;

  const closeStream = useCallback(() => {
    streamRef.current?.stream.close();
    streamRef.current = null;
  }, []);

  const finalizeGeneration = useCallback(
    (snapshot: GenerationSnapshotDto) => {
      if (finalizedRef.current.has(snapshot.id)) return;
      finalizedRef.current.add(snapshot.id);
      closeStream();
      void refreshConversations();
    },
    [closeStream, refreshConversations],
  );

  const handleStreamEvent = useCallback(
    (conversationId: string, generationId: string, event: GenerationStreamEvent) => {
      const current = stateRef.current;
      if (current.conversationId !== conversationId) return;
      const generation = current.generation;
      if (generation && generation.id !== generationId) return;

      switch (event.type) {
        case 'snapshot':
        case 'resync': {
          if (event.generation.id !== generationId) return;
          dispatch({ type: 'snapshot', snapshot: event.generation, now: Date.now() });
          if (isTerminal(event.generation.state)) finalizeGeneration(event.generation);
          return;
        }
        case 'terminal': {
          dispatch({ type: 'terminal', snapshot: event.generation, now: Date.now() });
          finalizeGeneration(event.generation);
          return;
        }
        case 'state': {
          dispatch({
            type: 'generationState',
            generationId: event.generationId,
            state: event.state,
          });
          return;
        }
        case 'reasoning': {
          dispatch({
            type: 'reasoning',
            generationId: event.generationId,
            delta: event.delta,
          });
          return;
        }
        case 'tool': {
          dispatch({
            type: 'tool',
            generationId: event.generationId,
            tool: event.tool,
            label: event.label,
            status: event.status,
          });
          return;
        }
        case 'content': {
          const assistant = generation
            ? current.messages.find((message) => message.id === generation.assistantMessageId)
            : undefined;
          const thoughtMs =
            generation && assistant && assistant.content.length === 0
              ? thinkingDuration(generation.startedAt, null, Date.now())
              : null;
          dispatch({
            type: 'content',
            generationId: event.generationId,
            delta: event.delta,
            thoughtMs,
          });
          return;
        }
      }
    },
    [finalizeGeneration],
  );

  const subscribeToGeneration = useCallback(
    (conversationId: string, generationId: string) => {
      if (streamRef.current?.generationId === generationId) return;
      closeStream();
      dispatch({ type: 'streamStatus', status: 'connecting' });
      const stream = subscribeGeneration(generationId, {
        onEvent: (event) => handleStreamEvent(conversationId, generationId, event),
        onOpen: () => {
          if (stateRef.current.conversationId === conversationId) {
            dispatch({ type: 'streamStatus', status: 'open' });
          }
        },
        onError: () => {
          if (stateRef.current.conversationId !== conversationId) return;
          dispatch({ type: 'streamStatus', status: 'reconnecting' });
          const now = Date.now();
          if (now - lastRevalidateRef.current > 10_000) {
            lastRevalidateRef.current = now;
            void revalidateSession();
          }
        },
      });
      streamRef.current = { generationId, stream };
    },
    [closeStream, handleStreamEvent, revalidateSession],
  );

  const resumeGeneration = useCallback(
    async (conversationId: string, generationId: string) => {
      if (stateRef.current.conversationId !== conversationId) return;
      if (
        stateRef.current.generation?.id === generationId &&
        streamRef.current?.generationId === generationId
      ) {
        return;
      }
      dispatch({ type: 'streamStatus', status: 'connecting' });
      if (!stateRef.current.generation) {
        dispatch({
          type: 'generationPending',
          conversationId,
          generationId,
          startedAt: new Date().toISOString(),
        });
      }
      try {
        const snapshot = await api.getGeneration(generationId);
        if (stateRef.current.conversationId !== conversationId) return;
        if (isTerminal(snapshot.state)) {
          dispatch({ type: 'snapshot', snapshot, now: Date.now() });
          finalizeGeneration(snapshot);
          return;
        }
        const alreadyObserving = stateRef.current.generation?.id === generationId;
        dispatch({
          type: 'generationStart',
          generation: toGenerationView(snapshot),
          assistant: assistantFromSnapshot(snapshot),
          announce: !alreadyObserving,
        });
        subscribeToGeneration(conversationId, generationId);
      } catch (error) {
        if (isAbortError(error) || isStaleError(error) || isUnauthenticated(error)) return;
        if (stateRef.current.conversationId !== conversationId) return;
        if (error instanceof ApiError && error.code === 'GENERATION_NOT_FOUND') {
          dispatch({ type: 'generationMissing' });
          void refreshConversations();
          return;
        }
        subscribeToGeneration(conversationId, generationId);
      }
    },
    [dispatch, finalizeGeneration, refreshConversations, subscribeToGeneration],
  );

  const loadConversation = useCallback(
    async (id: string) => {
      closeStream();
      dispatch({ type: 'open', id });
      dispatch({ type: 'loadStart', id });
      try {
        const conversation = await api.getConversation(id);
        if (stateRef.current.conversationId !== id) return;
        dispatch({ type: 'loadSuccess', conversation });
        if (conversation.activeGenerationId) {
          void resumeGeneration(id, conversation.activeGenerationId);
        }
      } catch (error) {
        if (isAbortError(error) || isStaleError(error) || isUnauthenticated(error)) return;
        if (stateRef.current.conversationId !== id) return;
        const apiError = asApiError(error);
        // A conversation restored from storage may have been deleted since the
        // last visit; land on the welcome view instead of a dead-end error.
        if (apiError.code === 'NOT_FOUND') {
          dispatch({ type: 'open', id: null });
          return;
        }
        dispatch({ type: 'loadError', id, error: apiError });
      }
    },
    [closeStream, resumeGeneration],
  );

  const openConversation = useCallback(
    (id: string) => {
      void loadConversation(id);
    },
    [loadConversation],
  );

  const clearConversation = useCallback(() => {
    closeStream();
    dispatch({ type: 'open', id: null });
  }, [closeStream]);

  const reloadConversation = useCallback(() => {
    const id = stateRef.current.conversationId;
    if (id) void loadConversation(id);
  }, [loadConversation]);

  const sendMessage = useCallback(
    async (input: SendMessageInput) => {
      const current = stateRef.current;
      if (current.sending || current.generation) {
        throw new ApiError('GENERATION_IN_PROGRESS', 'A response is already in progress.');
      }

      let conversationId = current.conversationId;
      let createdFromNew = false;
      if (!conversationId) {
        try {
          const conversation = await conversations.create();
          conversationId = conversation.id;
          createdFromNew = true;
          moveDraft(NEW_CONVERSATION_KEY, conversationId);
          dispatch({ type: 'adopt', conversation });
          conversations.upsert(conversation);
        } catch (error) {
          // The composer cleared itself before calling; put the draft back so a
          // failed first send (including a 401) never loses it.
          saveDraft(NEW_CONVERSATION_KEY, {
            text: input.content,
            attachments: input.attachments,
          });
          throw error;
        }
      }

      const targetConversation = conversationId;
      const clientKey =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;

      const userMessage: ChatMessage = {
        id: `local-${clientKey}`,
        clientKey,
        role: 'user',
        content: input.content,
        reasoning: null,
        status: null,
        provider: null,
        model: null,
        attachments: input.attachments.map(attachmentRefFromDto),
        tools: [],
        optimistic: true,
        localOnly: true,
        streaming: false,
        thoughtMs: null,
        generationError: null,
      };

      dispatch({ type: 'sendStart', message: userMessage });
      models.select(targetConversation, {
        providerId: input.providerId,
        modelId: input.modelId,
      });

      try {
        const started = await api.startGeneration({
          conversationId: targetConversation,
          providerId: input.providerId,
          modelId: input.modelId,
          content: input.content,
          attachmentIds: input.attachmentIds.length > 0 ? input.attachmentIds : undefined,
        });

        clearDraft(targetConversation);
        if (createdFromNew) clearDraft(NEW_CONVERSATION_KEY);

        if (stateRef.current.conversationId !== targetConversation) {
          void refreshConversations();
          return;
        }

        dispatch({
          type: 'sendReconcile',
          conversationId: targetConversation,
          clientKey,
          userMessageId: started.userMessageId,
        });

        dispatch({
          type: 'generationStart',
          generation: {
            id: started.generationId,
            conversationId: targetConversation,
            userMessageId: started.userMessageId,
            assistantMessageId: started.assistantMessageId,
            state: 'pending',
            startedAt: new Date().toISOString(),
            finishedAt: null,
            error: null,
            status: null,
          },
          assistant: streamingAssistant(started.assistantMessageId),
          announce: true,
        });

        subscribeToGeneration(targetConversation, started.generationId);
        void refreshConversations();
      } catch (error) {
        // Preserve the text and ready attachments under the conversation that
        // now owns the draft. On a 401 the composer unmounts before its own
        // catch can restore state, so this is the durable copy.
        saveDraft(targetConversation, {
          text: input.content,
          attachments: input.attachments,
        });
        if (stateRef.current.conversationId === targetConversation) {
          dispatch({ type: 'sendFail', clientKey, error: asApiError(error) });
        }
        throw error;
      }
    },
    [conversations, models, dispatch, refreshConversations, subscribeToGeneration],
  );

  const startRewoundGeneration = useCallback(
    async (content: string | null) => {
      const current = stateRef.current;
      const conversationId = current.conversationId;
      if (!conversationId) return;
      if (current.sending || current.generation) {
        toast.notify({
          variant: 'error',
          message: 'Wait for the current response to finish.',
          title: 'A response is already in progress',
        });
        return;
      }
      const selection = models.selectionFor(conversationId);
      if (!selection) {
        toast.notify({
          variant: 'error',
          message: 'Pick a model in the composer first.',
          title: 'No model selected',
        });
        return;
      }

      dispatch({ type: 'rewind', content });
      const failureTitle =
        content === null ? 'Could not regenerate the reply' : 'Could not apply the edit';
      try {
        const started =
          content === null
            ? await api.regenerateGeneration({
                conversationId,
                providerId: selection.providerId,
                modelId: selection.modelId,
              })
            : await api.editLastGeneration({
                conversationId,
                providerId: selection.providerId,
                modelId: selection.modelId,
                content,
              });
        if (stateRef.current.conversationId !== conversationId) {
          void refreshConversations();
          return;
        }
        dispatch({
          type: 'generationStart',
          generation: {
            id: started.generationId,
            conversationId,
            userMessageId: started.userMessageId,
            assistantMessageId: started.assistantMessageId,
            state: 'pending',
            startedAt: new Date().toISOString(),
            finishedAt: null,
            error: null,
            status: null,
          },
          assistant: streamingAssistant(started.assistantMessageId),
          announce: true,
        });
        subscribeToGeneration(conversationId, started.generationId);
        void refreshConversations();
      } catch (error) {
        if (!isAbortError(error) && !isStaleError(error) && !isUnauthenticated(error)) {
          toast.notify({ variant: 'error', message: errorMessage(error), title: failureTitle });
        }
        await loadConversation(conversationId);
      }
    },
    [dispatch, loadConversation, models, refreshConversations, subscribeToGeneration, toast],
  );

  const regenerateLast = useCallback(async () => {
    await startRewoundGeneration(null);
  }, [startRewoundGeneration]);

  const editLast = useCallback(
    async (content: string) => {
      const text = content.trim();
      if (!text) {
        toast.notify({ variant: 'error', message: 'The message cannot be empty.' });
        return;
      }
      await startRewoundGeneration(text);
    },
    [startRewoundGeneration, toast],
  );

  const stopGeneration = useCallback(async () => {
    const generation = stateRef.current.generation;
    if (!generation) return;
    try {
      const snapshot = await api.cancelGeneration(generation.id);
      if (stateRef.current.generation?.id !== generation.id) return;
      dispatch({ type: 'snapshot', snapshot, now: Date.now() });
      if (isTerminal(snapshot.state)) finalizeGeneration(snapshot);
    } catch (error) {
      if (isAbortError(error) || isStaleError(error) || isUnauthenticated(error)) return;
      toast.notify({
        variant: 'error',
        message: errorMessage(error),
        title: 'Could not stop the response',
      });
    }
  }, [finalizeGeneration, toast]);

  const dismissSendError = useCallback(() => {
    dispatch({ type: 'dismissSendError' });
  }, []);

  useEffect(() => {
    if (auth.status === 'unauthenticated') {
      closeStream();
      dispatch({ type: 'logout' });
      return;
    }
    if (auth.status === 'authenticated') {
      const id = stateRef.current.conversationId;
      if (id) void loadConversation(id);
    }
  }, [auth.status, auth.sessionEpoch, closeStream, loadConversation]);

  useEffect(() => () => closeStream(), [closeStream]);

  const value = useMemo<ChatContextValue>(
    () => ({
      ...state,
      openConversation,
      clearConversation,
      reloadConversation,
      sendMessage,
      regenerateLast,
      editLast,
      stopGeneration,
      dismissSendError,
    }),
    [
      state,
      openConversation,
      clearConversation,
      reloadConversation,
      sendMessage,
      regenerateLast,
      editLast,
      stopGeneration,
      dismissSendError,
    ],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat(): ChatContextValue {
  const value = useContext(ChatContext);
  if (!value) throw new Error('useChat must be used inside ChatProvider');
  return value;
}
