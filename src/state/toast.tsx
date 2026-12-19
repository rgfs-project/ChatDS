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
import { createPortal } from 'react-dom';
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';
import { cx } from '../lib/cn';
import { IconButton } from '../components/ui/Button';

export type ToastVariant = 'info' | 'success' | 'error';

export interface ToastInput {
  message: string;
  title?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: string;
  variant: ToastVariant;
  durationMs: number;
  leaving: boolean;
}

interface ToastContextValue {
  notify: (input: ToastInput | string) => string;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `toast-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const removalTimers = useRef(new Map<string, number>());
  const dismissing = useRef(new Set<string>());

  const remove = useCallback((id: string) => {
    const timer = removalTimers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    removalTimers.current.delete(id);
    dismissing.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      if (dismissing.current.has(id)) return;
      dismissing.current.add(id);
      setToasts((current) =>
        current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)),
      );
      const timer = window.setTimeout(() => remove(id), 160);
      removalTimers.current.set(id, timer);
    },
    [remove],
  );

  const notify = useCallback((input: ToastInput | string) => {
    const normalized: ToastInput = typeof input === 'string' ? { message: input } : input;
    const variant = normalized.variant ?? 'info';
    const item: ToastItem = {
      ...normalized,
      id: newId(),
      variant,
      durationMs: normalized.durationMs ?? (variant === 'error' ? 8000 : 5000),
      leaving: false,
    };
    setToasts((current) => [...current.slice(-3), item]);
    return item.id;
  }, []);

  useEffect(() => {
    const timers = removalTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(() => ({ notify, dismiss }), [notify, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="toast-viewport" aria-label="Notifications">
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>,
    document.body,
  );
}

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (toast.leaving || paused) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.durationMs, toast.leaving, paused, onDismiss]);

  const Icon =
    toast.variant === 'success' ? CheckCircle2 : toast.variant === 'error' ? CircleAlert : Info;

  return (
    <div
      className={cx('toast', `toast--${toast.variant}`, toast.leaving && 'toast--leaving')}
      role={toast.variant === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false);
      }}
    >
      <Icon className="toast__icon" size={18} strokeWidth={1.8} aria-hidden="true" />
      <div className="toast__body">
        {toast.title ? <p className="toast__title">{toast.title}</p> : null}
        <p className="toast__message">{toast.message}</p>
      </div>
      <IconButton
        label="Dismiss notification"
        size="sm"
        className="toast__close"
        onClick={() => onDismiss(toast.id)}
      >
        <X size={16} strokeWidth={1.8} aria-hidden="true" />
      </IconButton>
    </div>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside ToastProvider');
  return value;
}
