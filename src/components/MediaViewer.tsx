import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { AttachmentRefDto } from '@shared/api';
import { api } from '../api/endpoints';
import { cx } from '../lib/cn';
import { useFocusTrap } from '../lib/useFocusTrap';
import { usePresence } from '../lib/usePresence';
import { IconButton } from './ui/Button';

interface MediaViewerProps {
  open: boolean;
  images: AttachmentRefDto[];
  startIndex: number;
  onClose: () => void;
}

/**
 * Full-window viewer for the images in one message. It is an overlay, not a
 * page: the transcript stays where it is behind the scrim, so closing returns a
 * person to the exact thumbnail they clicked.
 */
export function MediaViewer({ open, images, startIndex, onClose }: MediaViewerProps) {
  const [index, setIndex] = useState(startIndex);
  const containerRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const { mounted, closing } = usePresence(open);
  useFocusTrap(containerRef, open && mounted, onClose);

  useEffect(() => {
    if (open && !wasOpen.current) setIndex(startIndex);
    wasOpen.current = open;
  }, [open, startIndex]);

  const count = images.length;
  const current = images[Math.min(index, Math.max(count - 1, 0))];
  const wrap = useCallback(
    (value: number) => (count > 0 ? ((value % count) + count) % count : 0),
    [count],
  );
  const step = (delta: number) => {
    if (count < 2) return;
    setIndex((value) => wrap(value + delta));
  };

  /* The arrows listen on the document, like the focus trap's Escape: a viewer
     that only listens on itself loses the key when focus is still settling. */
  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setIndex((value) => wrap(value + 1));
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setIndex((value) => wrap(value - 1));
      }
    };
    document.addEventListener('keydown', handleKey, true);
    return () => document.removeEventListener('keydown', handleKey, true);
  }, [open, wrap]);

  if (!mounted || !current || typeof document === 'undefined') return null;

  const url = api.attachmentContentUrl(current.id);

  return createPortal(
    <div
      ref={containerRef}
      className={cx('viewer', closing && 'is-closing')}
      role="dialog"
      aria-modal="true"
      aria-label={
        count > 1 ? `Image ${index + 1} of ${count}: ${current.filename}` : current.filename
      }
      tabIndex={-1}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <IconButton label="Close image" className="viewer__close" data-autofocus onClick={onClose}>
        <X size={16} strokeWidth={1.8} aria-hidden="true" />
      </IconButton>

      {count > 1 ? (
        <button
          type="button"
          className="viewer__step viewer__step--previous"
          onClick={() => step(-1)}
          aria-label="Previous image"
        >
          <ChevronLeft size={20} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}

      <img
        className="viewer__image"
        src={url}
        alt={current.filename}
        referrerPolicy="no-referrer"
      />

      {count > 1 ? (
        <button
          type="button"
          className="viewer__step viewer__step--next"
          onClick={() => step(1)}
          aria-label="Next image"
        >
          <ChevronRight size={20} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}

      <div className="viewer__bar">
        <span className="viewer__name">{current.filename}</span>
        {count > 1 ? <span className="viewer__count">{`${index + 1} of ${count}`}</span> : null}
        <a className="viewer__link" href={url} target="_blank" rel="noopener noreferrer">
          Open original
        </a>
      </div>
    </div>,
    document.body,
  );
}
