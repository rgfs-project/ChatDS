import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { cx } from '../../lib/cn';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { usePresence } from '../../lib/usePresence';
import { IconButton } from './Button';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  rail?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  closeLabel?: string;
  onBack?: () => void;
  backLabel?: string;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  rail,
  size = 'md',
  className,
  closeLabel = 'Close dialog',
  onBack,
  backLabel = 'Back',
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open);
  useFocusTrap(panelRef, open && mounted, onClose);

  if (!mounted || typeof document === 'undefined') return null;

  const header = (
    <div className="modal__header">
      {onBack ? (
        <IconButton label={backLabel} size="sm" className="modal__back" onClick={onBack}>
          <ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />
        </IconButton>
      ) : null}
      <div className="modal__heading">
        <h2 className="modal__title" id={titleId}>
          {title}
        </h2>
        {description ? (
          <p className="modal__description" id={descriptionId}>
            {description}
          </p>
        ) : null}
      </div>
      <IconButton label={closeLabel} size="sm" className="modal__close" onClick={onClose}>
        <X size={18} strokeWidth={1.8} aria-hidden="true" />
      </IconButton>
    </div>
  );

  return createPortal(
    <div
      className={cx('modal-backdrop', closing && 'is-closing')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={cx(
          'modal',
          `modal--${size}`,
          rail ? 'modal--with-rail' : null,
          closing && 'is-closing',
          className,
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        aria-hidden={open ? undefined : true}
        inert={!open ? true : undefined}
        tabIndex={-1}
      >
        {rail ? <div className="modal__rail">{rail}</div> : null}
        <div className="modal__main">
          {header}
          <div className="modal__body">{children}</div>
          {footer ? <div className="modal__footer">{footer}</div> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
