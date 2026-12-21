import { ChevronDown, EyeOff, RefreshCw, WifiOff } from 'lucide-react';
import { useModels } from '../state/models';
import type { ModelSelection } from '../state/models';
import { formatNumber } from '../lib/format';
import { cx } from '../lib/cn';
import { useDelayedFlag } from '../lib/useDelayedFlag';
import { Menu } from './ui/Menu';
import { Badge } from './ui/Badge';
import type { MenuItem } from './ui/Menu';

export interface ModelSelectorProps {
  conversationId: string | null;
  disabled?: boolean;
  hasImageAttachments?: boolean;
}

export function ModelSelector({
  conversationId,
  disabled = false,
  hasImageAttachments = false,
}: ModelSelectorProps) {
  const models = useModels();
  const selection = models.selectionFor(conversationId);
  const selected = models.findModel(selection);
  // A fast list would otherwise paint "Loading models…" for a single frame.
  const slowModelsLoad = useDelayedFlag(models.status === 'loading', 200);

  const items: MenuItem[] = [];
  for (const provider of models.providers) {
    const groupHint =
      provider.status === 'unavailable'
        ? 'Unavailable'
        : provider.status === 'stale' || provider.stale
          ? 'Stale list'
          : undefined;
    for (const model of provider.models) {
      const metaParts: string[] = [];
      if (provider.status === 'unavailable') metaParts.push('Unavailable');
      else if (provider.status === 'stale' || provider.stale) metaParts.push('Stale');
      if (!model.capabilities.vision) {
        metaParts.push(hasImageAttachments ? 'Cannot read images' : 'No vision');
      } else if (model.contextTokens) {
        metaParts.push(`${formatNumber(model.contextTokens)} tokens`);
      }
      const checked = selection?.providerId === provider.id && selection.modelId === model.id;
      items.push({
        id: `${provider.id}:${model.id}`,
        label: model.name,
        meta:
          metaParts.length > 0 ? (
            <>
              {metaParts.map((part) => (
                <span className="menu-item__fact" key={part}>
                  {part}
                </span>
              ))}
            </>
          ) : undefined,
        group: provider.name,
        groupHint,
        icon:
          provider.status === 'unavailable' ? (
            <WifiOff size={16} strokeWidth={1.8} />
          ) : !model.capabilities.vision ? (
            <EyeOff size={16} strokeWidth={1.8} />
          ) : undefined,
        checked,
        disabled: provider.status === 'unavailable',
        onSelect: () => {
          const next: ModelSelection = { providerId: provider.id, modelId: model.id };
          models.select(conversationId, next);
        },
      });
    }
  }
  items.push({
    id: 'refresh-models',
    label: models.refreshing ? 'Refreshing models…' : 'Refresh model list',
    icon: <RefreshCw size={16} strokeWidth={1.8} />,
    group: 'Models',
    disabled: models.refreshing,
    onSelect: () => {
      void models.load();
    },
  });

  const triggerLabel = selected
    ? selected.model.name
    : models.status === 'loading'
      ? slowModelsLoad
        ? 'Loading models…'
        : ''
      : models.noModels
        ? 'No models'
        : 'Choose a model';
  const providerName = selected?.provider.name ?? null;
  const providerStale =
    selected !== null && (selected.provider.status === 'stale' || selected.provider.stale === true);
  const providerDown = selected?.provider.status === 'unavailable';

  return (
    <Menu
      label="Choose model"
      triggerClassName={cx(
        'model-trigger',
        !selected && 'model-trigger--empty',
        disabled && 'is-disabled',
      )}
      disabled={disabled}
      items={items}
      trigger={
        <>
          <span className="model-trigger__text">
            <span className="model-trigger__name">{triggerLabel}</span>
            {providerName ? (
              <span className="model-trigger__provider">
                {providerName}
                {providerStale ? <Badge tone="warning">Stale</Badge> : null}
                {providerDown ? <Badge tone="danger">Unavailable</Badge> : null}
              </span>
            ) : null}
          </span>
          <ChevronDown
            className="model-trigger__chevron"
            size={16}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </>
      }
    />
  );
}
