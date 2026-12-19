import { useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx } from '../../lib/cn';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { usePresence } from '../../lib/usePresence';
import { IconButton } from './Button';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  id?: string;
}

/** Modal navigation drawer used below the 768px breakpoint. */
export function Drawer({ open, onClose, label, children, id }: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { mounted, closing } = usePresence(open);
  useFocusTrap(panelRef, open && mounted, onClose);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={cx('drawer-backdrop', closing && 'is-closing')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        id={id}
        className={cx('drawer', closing && 'is-closing')}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-hidden={open ? undefined : true}
        inert={!open ? true : undefined}
        tabIndex={-1}
      >
        <div className="drawer__bar">
          <span className="drawer__brand">ChatDS</span>
          <IconButton label="Close navigation" size="sm" onClick={onClose} data-autofocus>
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </div>
        <div className="drawer__content">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
