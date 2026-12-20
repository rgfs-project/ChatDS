import { useState } from 'react';
import { AlertTriangle, FileText } from 'lucide-react';
import type { AttachmentRefDto } from '@shared/api';
import { api } from '../api/endpoints';
import { formatBytes } from '../lib/format';
import { MediaViewer } from './MediaViewer';

export function MessageAttachments({
  attachments,
  className,
}: {
  attachments: AttachmentRefDto[];
  className?: string;
}) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const images = attachments.filter(
    (attachment) => attachment.kind === 'image' && !attachment.missing,
  );

  if (attachments.length === 0) return null;

  return (
    <ul className={`message-attachments ${className ?? ''}`} aria-label="Attachments">
      {attachments.map((attachment) => {
        const url = api.attachmentContentUrl(attachment.id);
        if (attachment.missing) {
          return (
            <li key={attachment.id} className="attachment attachment--missing" role="note">
              <AlertTriangle size={16} strokeWidth={1.8} aria-hidden="true" />
              <span className="attachment__name">{attachment.filename}</span>
              <span className="attachment__note">Unavailable</span>
            </li>
          );
        }
        if (attachment.kind === 'image') {
          const imageIndex = images.findIndex((image) => image.id === attachment.id);
          return (
            <li key={attachment.id} className="attachment attachment--image">
              <button
                type="button"
                className="attachment__open"
                onClick={() => setViewerIndex(imageIndex)}
                aria-label={`Open image ${attachment.filename}`}
              >
                <img
                  src={url}
                  alt={attachment.filename}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                />
              </button>
            </li>
          );
        }
        return (
          <li key={attachment.id} className="attachment attachment--file">
            <a href={url} target="_blank" rel="noopener noreferrer">
              <FileText size={16} strokeWidth={1.6} aria-hidden="true" />
              <span className="attachment__text">
                <span className="attachment__name">{attachment.filename}</span>
                <span className="attachment__note">{formatBytes(attachment.size)}</span>
              </span>
            </a>
          </li>
        );
      })}
      <MediaViewer
        open={viewerIndex !== null}
        images={images}
        startIndex={viewerIndex ?? 0}
        onClose={() => setViewerIndex(null)}
      />
    </ul>
  );
}
