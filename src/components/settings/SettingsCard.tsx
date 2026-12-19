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
    <section className="settings-group" aria-labelledby={titleId}>
      <div className="settings-group__head">
        <h3 id={titleId} className="settings-group__title">
          {title}
        </h3>
        {description ? <p className="settings-group__description">{description}</p> : null}
      </div>
      {children ? <div className="settings-group__card">{children}</div> : null}
    </section>
  );
}
