import type { ReactNode } from 'react';
import { WifiOff } from 'lucide-react';
import { useDelayedFlag } from '../../lib/useDelayedFlag';
import type { useModels } from '../../state/models';

type ModelsState = ReturnType<typeof useModels>;

/**
 * The single note above the composer, chosen in priority order: a conversation
 * still loading, models still loading, nothing configured, everything down, the
 * selected provider down, or a stale model list. Loading notes are held back
 * 200ms so an answer that arrives in a blink never flashes.
 */
export function ComposerNote({
  loadingConversation,
  models,
  providerUnavailable,
}: {
  loadingConversation: boolean;
  models: ModelsState;
  providerUnavailable: boolean;
}): ReactNode {
  const slowLoad = useDelayedFlag(loadingConversation, 200);
  const slowModelsLoad = useDelayedFlag(models.status === 'loading', 200);

  if (slowLoad) return <p className="composer__note">Loading conversation…</p>;
  if (models.status === 'loading' && models.providers.length === 0) {
    // Held back with the rest: a list that answers in a blink must not flash.
    return slowModelsLoad ? <p className="composer__note">Loading models…</p> : null;
  }
  if (models.noModels) {
    return (
      <p className="composer__note">
        No models are available. An administrator needs to add a provider.
      </p>
    );
  }
  if (models.allUnavailable) {
    return (
      <p className="composer__note composer__note--error">
        <WifiOff size={16} strokeWidth={1.8} aria-hidden="true" />
        All providers are unavailable.
        <button type="button" className="text-button" onClick={() => void models.load()}>
          Retry
        </button>
      </p>
    );
  }
  if (providerUnavailable) {
    return (
      <p className="composer__note composer__note--error">
        The selected provider is unavailable. Choose another model.
      </p>
    );
  }
  if (models.error) {
    return (
      <p className="composer__note composer__note--error">
        The model list may be out of date.
        <button type="button" className="text-button" onClick={() => void models.load()}>
          Refresh
        </button>
      </p>
    );
  }
  return null;
}
