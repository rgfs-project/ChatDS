import { useId } from 'react';
import type { ReactNode } from 'react';

export function SettingsCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="settings-card" aria-labelledby={titleId}>
      <h3 id={titleId} className="settings-card__title">
        {title}
      </h3>
      {description ? <p className="settings-card__description">{description}</p> : null}
      {children ? <div className="settings-card__body">{children}</div> : null}
    </section>
  );
}
