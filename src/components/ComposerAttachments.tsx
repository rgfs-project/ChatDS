import { FileText, Image as ImageIcon, X } from 'lucide-react';
import type { AttachmentDto } from '@shared/api';
import { formatBytes } from '../lib/format';
import { cx } from '../lib/cn';
import { Badge } from './ui/Badge';

export interface ComposerAttachment {
  localId: string;
  file: File | null;
  dto: AttachmentDto | null;
  status: 'uploading' | 'ready' | 'error';
  progress: number;
  error: string | null;
}

export function ComposerAttachmentList({
  items,
  disabled = false,
  onRemove,
}: {
  items: ComposerAttachment[];
  disabled?: boolean;
  onRemove: (localId: string) => void;
}) {
  if (items.length === 0) return null;

  return (
    <ul className="composer-attachments" aria-label="Files to attach">
      {items.map((item) => {
        const name = item.dto?.filename ?? item.file?.name ?? 'Attachment';
        const size = item.dto?.size ?? item.file?.size ?? 0;
        const isImage = item.dto ? item.dto.kind === 'image' : item.file?.type.startsWith('image/');
        return (
          <li
            key={item.localId}
            className={cx(
              'attachment-chip',
              `attachment-chip--${item.status}`,
              item.error && 'attachment-chip--error',
            )}
          >
            <span className="attachment-chip__icon" aria-hidden="true">
              {isImage ? (
                <ImageIcon size={16} strokeWidth={1.7} />
              ) : (
                <FileText size={16} strokeWidth={1.7} />
              )}
            </span>
            <span className="attachment-chip__body">
              <span className="attachment-chip__name" title={name}>
                {name}
              </span>
              <span className="attachment-chip__meta">
                {formatBytes(size)}
                {item.status === 'uploading' ? (
                  <span className="attachment-chip__meta-part">{item.progress}%</span>
                ) : item.status === 'ready' ? (
                  <Badge tone="success">Ready</Badge>
                ) : item.status === 'error' ? (
                  <Badge tone="danger">Rejected</Badge>
                ) : null}
              </span>
              {item.status === 'uploading' ? (
                <span
                  className="attachment-chip__progress"
                  role="progressbar"
                  aria-label={`Uploading ${name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={item.progress}
                >
                  <span style={{ width: `${item.progress}%` }} />
                </span>
              ) : null}
              {item.error ? <span className="attachment-chip__error">{item.error}</span> : null}
            </span>
            <button
              type="button"
              className="attachment-chip__remove"
              aria-label={`Remove ${name}`}
              onClick={() => onRemove(item.localId)}
              disabled={disabled}
            >
              <X size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
