import type { ReactNode } from 'react';
import { cx } from '../lib/cn';

/**
 * The frame the app will use, painted while the session is still unknown.
 *
 * A centred wordmark said "something is loading"; the frame says the app is
 * here and only its content is missing. It claims no identity — no account row,
 * no conversations, no composer — because the tab does not know one yet, and a
 * signed-out reader must never see a signed-in-looking shell.
 *
 * The same markup is in `index.html`, inside `#root`, so the document paints
 * the frame before the bundle runs, and `index.html` carries the critical CSS
 * to paint it, because in development the app's stylesheet arrives with the
 * bundle and would otherwise leave raw text in the corner. A test fails if the
 * markup or that CSS drifts.
 */
export function BootShell({
  message = 'Loading ChatDS…',
  visible = false,
  children,
}: {
  message?: string;
  visible?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="app-shell app-shell--boot" aria-busy="true">
      <div className="app-body">
        <aside className="sidebar sidebar--boot" aria-hidden="true">
          <div className="sidebar__inner">
            <div className="sidebar__brand">
              <span className="sidebar__brand-link">
                <span className="sidebar__brand-name">ChatDS</span>
              </span>
              <span className="sidebar__brand-actions">
                <span className="boot-shell__spacer" />
              </span>
            </div>
          </div>
        </aside>
        <main id="main" className="app-main">
          <div className="titlebar">
            <p className="titlebar__title">ChatDS</p>
          </div>
          <div className="boot-shell__body">
            <p
              className={cx('boot-shell__note', !visible && 'sr-only')}
              role="status"
              aria-live="polite"
            >
              {message}
            </p>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
