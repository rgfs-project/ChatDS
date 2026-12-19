import { AlertTriangle, FileText } from 'lucide-react';
import type { AttachmentRefDto } from '@shared/api';
import { api } from '../api/endpoints';
import { formatBytes } from '../lib/format';

export function MessageAttachments({
  attachments,
  className,
}: {
  attachments: AttachmentRefDto[];
  className?: string;
}) {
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
          return (
            <li key={attachment.id} className="attachment attachment--image">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open image ${attachment.filename}`}
              >
                <img
                  src={url}
                  alt={attachment.filename}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                />
              </a>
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
    </ul>
  );
}
