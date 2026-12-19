import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { ConversationDto, ConversationSummaryDto } from '@shared/api';
import { asApiError, isAbortError, isStaleError } from '../api/client';
import type { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import { isUnauthenticated } from '../lib/errors';
import { useAuth } from './auth';

type ConversationsStatus = 'idle' | 'loading' | 'success' | 'error';

interface ConversationsState {
  status: ConversationsStatus;
  items: ConversationSummaryDto[];
  error: ApiError | null;
  refreshing: boolean;
  creating: boolean;
}

interface ConversationsContextValue extends ConversationsState {
  load: () => Promise<void>;
  refresh: () => Promise<void>;
  create: () => Promise<ConversationDto>;
  rename: (id: string, title: string) => Promise<ConversationDto>;
  remove: (id: string) => Promise<void>;
  upsert: (conversation: ConversationSummaryDto) => void;
  get: (id: string) => ConversationSummaryDto | null;
}

const ConversationsContext = createContext<ConversationsContextValue | null>(null);

function toSummary(conversation: ConversationDto): ConversationSummaryDto {
  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messageCount: conversation.messageCount,
    malformed: conversation.malformed,
  };
}

function sortConversations(items: ConversationSummaryDto[]): ConversationSummaryDto[] {
  return [...items].sort((a, b) => {
    const left = new Date(b.updatedAt).getTime();
    const right = new Date(a.updatedAt).getTime();
    return (Number.isFinite(left) ? left : 0) - (Number.isFinite(right) ? right : 0);
  });
}

export function ConversationsProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [state, setState] = useState<ConversationsState>({
    status: 'idle',
    items: [],
    error: null,
    refreshing: false,
    creating: false,
  });
  const creationRef = useRef<Promise<ConversationDto> | null>(null);

  const load = useCallback(async () => {
    setState((previous) => ({
      ...previous,
      status: previous.items.length > 0 ? 'success' : 'loading',
      error: null,
      refreshing: previous.items.length > 0,
    }));
    try {
      const data = await api.listConversations();
      setState((previous) => ({
        ...previous,
        status: 'success',
        items: sortConversations(data.conversations),
        error: null,
        refreshing: false,
      }));
    } catch (error) {
      if (isUnauthenticated(error)) {
        setState((previous) => ({
          ...previous,
          status: 'idle',
          items: [],
          error: null,
          refreshing: false,
        }));
        return;
      }
      if (isAbortError(error) || isStaleError(error)) return;
      setState((previous) => ({
        ...previous,
        status: previous.items.length > 0 ? 'success' : 'error',
        error: asApiError(error),
        refreshing: false,
      }));
    }
  }, []);

  const create = useCallback((): Promise<ConversationDto> => {
    // The welcome composer and the sidebar can both race to create the first
    // conversation. Share one in-flight POST so a quick "New conversation"
    // followed by "Send" cannot produce two empty conversations.
    if (creationRef.current) return creationRef.current;

    setState((previous) => ({ ...previous, creating: true }));
    const request = api
      .createConversation()
      .then((conversation) => {
        setState((previous) => ({
          ...previous,
          status: 'success',
          items: sortConversations([toSummary(conversation), ...previous.items]),
          error: null,
          creating: false,
        }));
        return conversation;
      })
      .catch((error: unknown) => {
        setState((previous) => ({ ...previous, creating: false }));
        throw error;
      })
      .finally(() => {
        if (creationRef.current === request) creationRef.current = null;
      });
    creationRef.current = request;
    return request;
  }, []);

  const rename = useCallback(async (id: string, title: string): Promise<ConversationDto> => {
    const conversation = await api.renameConversation(id, title);
    setState((previous) => ({
      ...previous,
      items: sortConversations(
        previous.items.map((item) => (item.id === id ? toSummary(conversation) : item)),
      ),
    }));
    return conversation;
  }, []);

  const remove = useCallback(async (id: string): Promise<void> => {
    await api.deleteConversation(id);
    setState((previous) => ({
      ...previous,
      items: previous.items.filter((item) => item.id !== id),
    }));
  }, []);

  const upsert = useCallback((conversation: ConversationSummaryDto) => {
    setState((previous) => {
      const remaining = previous.items.filter((item) => item.id !== conversation.id);
      return {
        ...previous,
        status: 'success',
        items: sortConversations([conversation, ...remaining]),
      };
    });
  }, []);

  useEffect(() => {
    if (auth.status !== 'unauthenticated') return;
    setState({
      status: 'idle',
      items: [],
      error: null,
      refreshing: false,
      creating: false,
    });
  }, [auth.status]);

  const value = useMemo<ConversationsContextValue>(
    () => ({
      ...state,
      load,
      refresh: load,
      create,
      rename,
      remove,
      upsert,
      get: (id) => state.items.find((item) => item.id === id) ?? null,
    }),
    [state, load, create, rename, remove, upsert],
  );

  return <ConversationsContext.Provider value={value}>{children}</ConversationsContext.Provider>;
}

export function useConversations(): ConversationsContextValue {
  const value = useContext(ConversationsContext);
  if (!value) throw new Error('useConversations must be used inside ConversationsProvider');
  return value;
}
