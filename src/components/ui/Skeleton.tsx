import { cx } from '../../lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return <span className={cx('skeleton', className)} aria-hidden="true" />;
}

export function SkeletonLines({ count = 3 }: { count?: number }) {
  return (
    <div className="skeleton-lines" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={cx('skeleton', 'skeleton--line', index === count - 1 && 'skeleton--short')}
        />
      ))}
    </div>
  );
}
