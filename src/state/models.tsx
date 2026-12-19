import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ModelDto, ProviderModelsDto } from '@shared/api';
import { asApiError, isAbortError, isStaleError } from '../api/client';
import type { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import { NEW_CONVERSATION_KEY } from '../lib/drafts';
import { isUnauthenticated } from '../lib/errors';

export interface ModelSelection {
  providerId: string;
  modelId: string;
}

export interface SelectedModel {
  provider: ProviderModelsDto;
  model: ModelDto;
}

type ModelsStatus = 'idle' | 'loading' | 'success' | 'error';

interface ModelsState {
  status: ModelsStatus;
  providers: ProviderModelsDto[];
  error: ApiError | null;
  refreshing: boolean;
}

interface ModelsContextValue extends ModelsState {
  load: () => Promise<void>;
  selectionFor: (conversationId: string | null) => ModelSelection | null;
  select: (conversationId: string | null, selection: ModelSelection) => void;
  findModel: (selection: ModelSelection | null) => SelectedModel | null;
  defaultSelection: () => ModelSelection | null;
  totalModels: number;
  availableModels: number;
  noModels: boolean;
  allUnavailable: boolean;
}

const ModelsContext = createContext<ModelsContextValue | null>(null);
const STORAGE_KEY = 'chatds.model';

function isSelection(value: unknown): value is ModelSelection {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { providerId?: unknown; modelId?: unknown };
  return typeof candidate.providerId === 'string' && typeof candidate.modelId === 'string';
}

function readOverallSelection(): ModelSelection | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSelection(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeOverallSelection(selection: ModelSelection | null): void {
  try {
    if (!selection) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Storage may be unavailable; this tab still remembers the selection.
  }
}

export function ModelsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ModelsState>({
    status: 'idle',
    providers: [],
    error: null,
    refreshing: false,
  });
  const [overall, setOverall] = useState<ModelSelection | null>(readOverallSelection);
  const [byConversation, setByConversation] = useState<Map<string, ModelSelection>>(
    () => new Map(),
  );

  const load = useCallback(async () => {
    setState((previous) => ({
      ...previous,
      status: previous.providers.length > 0 ? 'success' : 'loading',
      error: null,
      refreshing: previous.providers.length > 0,
    }));
    try {
      const data = await api.listModels();
      setState({
        status: 'success',
        providers: data.providers,
        error: null,
        refreshing: false,
      });
    } catch (error) {
      if (isUnauthenticated(error) || isAbortError(error) || isStaleError(error)) return;
      setState((previous) => ({
        ...previous,
        status: previous.providers.length > 0 ? 'success' : 'error',
        error: asApiError(error),
        refreshing: false,
      }));
    }
  }, []);

  const findModel = useCallback(
    (selection: ModelSelection | null): SelectedModel | null => {
      if (!selection) return null;
      const provider = state.providers.find((item) => item.id === selection.providerId);
      if (!provider) return null;
      const model = provider.models.find((item) => item.id === selection.modelId);
      if (!model) return null;
      return { provider, model };
    },
    [state.providers],
  );

  const defaultSelection = useCallback((): ModelSelection | null => {
    for (const provider of state.providers) {
      if (provider.status === 'unavailable') continue;
      const model = provider.models[0];
      if (model) return { providerId: provider.id, modelId: model.id };
    }
    return null;
  }, [state.providers]);

  const selectionFor = useCallback(
    (conversationId: string | null): ModelSelection | null => {
      const key = conversationId ?? NEW_CONVERSATION_KEY;
      const stored = byConversation.get(key) ?? overall;
      if (stored && findModel(stored)) return stored;
      return defaultSelection();
    },
    [byConversation, overall, findModel, defaultSelection],
  );

  const select = useCallback((conversationId: string | null, selection: ModelSelection) => {
    const key = conversationId ?? NEW_CONVERSATION_KEY;
    setByConversation((current) => {
      const next = new Map(current);
      next.set(key, selection);
      return next;
    });
    setOverall(selection);
    writeOverallSelection(selection);
  }, []);

  const totalModels = state.providers.reduce((sum, provider) => sum + provider.models.length, 0);
  const availableModels = state.providers.reduce(
    (sum, provider) => sum + (provider.status === 'unavailable' ? 0 : provider.models.length),
    0,
  );
  const noModels = totalModels === 0;
  const allUnavailable = state.providers.length > 0 && availableModels === 0;

  const value = useMemo<ModelsContextValue>(
    () => ({
      ...state,
      load,
      selectionFor,
      select,
      findModel,
      defaultSelection,
      totalModels,
      availableModels,
      noModels,
      allUnavailable,
    }),
    [
      state,
      load,
      selectionFor,
      select,
      findModel,
      defaultSelection,
      totalModels,
      availableModels,
      noModels,
      allUnavailable,
    ],
  );

  return <ModelsContext.Provider value={value}>{children}</ModelsContext.Provider>;
}

export function useModels(): ModelsContextValue {
  const value = useContext(ModelsContext);
  if (!value) throw new Error('useModels must be used inside ModelsProvider');
  return value;
}

/** The first model of a provider, useful for admin default selectors. */
export function firstModel(provider: ProviderModelsDto | undefined): ModelDto | null {
  return provider?.models[0] ?? null;
}

/** Loads models once when the provider mounts after auth is already known. */
export function useModelsBootstrap(): void {
  const { load } = useModels();
  useEffect(() => {
    void load();
  }, [load]);
}
