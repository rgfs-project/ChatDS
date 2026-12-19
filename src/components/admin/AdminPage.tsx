import type { AdminRoute } from '../../lib/hashRoute';
import { ListChecks, ScrollText, Server, Settings, Users, Wrench } from 'lucide-react';
import { useAuth } from '../../state/auth';
import { navigateToChat, adminTabHref } from '../../lib/hashRoute';
import type { AdminTab } from '../../lib/hashRoute';
import { cx } from '../../lib/cn';
import { ErrorBoundary } from '../ErrorBoundary';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { AdminAudit } from './AdminAudit';
import { AdminMaintenance } from './AdminMaintenance';
import { AdminModels } from './AdminModels';
import { AdminProviders } from './AdminProviders';
import { AdminSettings } from './AdminSettings';
import { AdminUsers } from './AdminUsers';

const TABS: Array<{ id: AdminTab; label: string; icon: typeof Users }> = [
  { id: 'users', label: 'Users', icon: Users },
  { id: 'providers', label: 'Providers', icon: Server },
  { id: 'models', label: 'Models', icon: ListChecks },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
  { id: 'audit', label: 'Audit log', icon: ScrollText },
];

export function AdminPage({ route }: { route: AdminRoute }) {
  const auth = useAuth();

  if (auth.user?.role !== 'admin') {
    return (
      <div className="admin-page">
        <h1 id="main-heading" tabIndex={-1} className="admin-page__title">
          Administration
        </h1>
        <EmptyState
          title="Administrator access required"
          description="Your account does not have permission to view this section."
          actions={<Button onClick={navigateToChat}>Back to chat</Button>}
        />
      </div>
    );
  }

  return (
    <div className="admin-page">
      <header className="admin-page__header">
        <h1 id="main-heading" tabIndex={-1} className="admin-page__title">
          Administration
        </h1>
        <p className="admin-page__lead">
          Manage accounts, providers, models, limits, and server maintenance.
        </p>
      </header>

      <nav className="admin-tabs" aria-label="Administration sections">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = route.tab === tab.id;
          return (
            <a
              key={tab.id}
              href={adminTabHref(tab.id)}
              className={cx('admin-tab', active && 'is-active')}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>{tab.label}</span>
            </a>
          );
        })}
      </nav>

      <ErrorBoundary level="admin" resetKey={route.tab}>
        <div className="admin-panel">
          {route.tab === 'users' ? <AdminUsers /> : null}
          {route.tab === 'providers' ? <AdminProviders /> : null}
          {route.tab === 'models' ? <AdminModels /> : null}
          {route.tab === 'settings' ? <AdminSettings /> : null}
          {route.tab === 'maintenance' ? <AdminMaintenance /> : null}
          {route.tab === 'audit' ? <AdminAudit /> : null}
        </div>
      </ErrorBoundary>
    </div>
  );
}
