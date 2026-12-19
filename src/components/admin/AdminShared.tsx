import { useId } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { ApiError } from '../../api/client';
import { errorMessage } from '../../lib/errors';
import { Button } from '../ui/Button';
import { Skeleton, SkeletonLines } from '../ui/Skeleton';

export function AdminSection({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="admin-section" aria-labelledby={titleId}>
      <div className="admin-section__header">
        <div>
          <h2 id={titleId} className="admin-section__title">
            {title}
          </h2>
          {description ? <p className="admin-section__description">{description}</p> : null}
        </div>
        {actions ? <div className="admin-section__actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function AdminLoading({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="admin-loading" aria-busy="true">
      <p className="sr-only" role="status" aria-live="polite">
        {label}
      </p>
      {Array.from({ length: rows }, (_, index) => (
        <div className="admin-loading__row" key={index}>
          <Skeleton className="skeleton--meta" />
          <SkeletonLines count={2} />
        </div>
      ))}
    </div>
  );
}

export function AdminError({ error, onRetry }: { error: ApiError | null; onRetry: () => void }) {
  return (
    <div className="admin-error" role="alert">
      <AlertTriangle size={18} strokeWidth={1.8} aria-hidden="true" />
      <div>
        <p>{error ? errorMessage(error) : 'Could not load this section.'}</p>
        <Button
          size="sm"
          leadingIcon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
          onClick={onRetry}
        >
          Try again
        </Button>
      </div>
    </div>
  );
}
