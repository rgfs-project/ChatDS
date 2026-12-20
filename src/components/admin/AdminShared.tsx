import type { ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { ApiError } from '../../api/client';
import { errorMessage } from '../../lib/errors';
import { Button } from '../ui/Button';
import { Skeleton, SkeletonLines } from '../ui/Skeleton';

export function AdminToolbar({ children }: { children: ReactNode }) {
  return <div className="settings-toolbar">{children}</div>;
}

export function AdminLoading({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  // useResource keeps the last answer for a section, so this only paints when
  // there is nothing to show: a section opened for the first time. It paints
  // the rows at once — an empty panel under the heading is a worse flicker than
  // the rows themselves, and a revisit never reaches here.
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
      <AlertTriangle size={16} strokeWidth={1.8} aria-hidden="true" />
      <div>
        <p>{error ? errorMessage(error) : 'Could not load this section.'}</p>
        <Button
          size="sm"
          leadingIcon={<RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />}
          onClick={onRetry}
        >
          Try again
        </Button>
      </div>
    </div>
  );
}
