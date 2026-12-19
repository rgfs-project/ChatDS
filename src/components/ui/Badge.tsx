import type { ReactNode } from 'react';
import { cx } from '../../lib/cn';

export type BadgeTone = 'neutral' | 'accent' | 'danger' | 'success' | 'warning' | 'muted';

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return <span className={cx('badge', `badge--${tone}`, className)}>{children}</span>;
}
