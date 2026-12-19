import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useAuth } from '../../state/auth';
import { cx } from '../../lib/cn';
import { accountSectionHref, adminTabHref } from '../../lib/hashRoute';
import type { AccountSection, AdminTab, SettingsRoute } from '../../lib/hashRoute';
import { ErrorBoundary } from '../ErrorBoundary';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { AdminAudit } from '../admin/AdminAudit';
import { AdminMaintenance } from '../admin/AdminMaintenance';
import { AdminModels } from '../admin/AdminModels';
import { AdminProviders } from '../admin/AdminProviders';
import { AdminSettings } from '../admin/AdminSettings';
import { AdminUsers } from '../admin/AdminUsers';
import { AccountPreferences } from './AccountPreferences';
import { AccountProfile } from './AccountProfile';
import { AccountSecurity } from './AccountSecurity';
import { SettingsPageContext } from './SettingsPageContext';
import type { SettingsPage } from './SettingsPageContext';
import { ACCOUNT_ITEMS, ADMIN_ITEMS, accountLabel, adminLabel } from './sections';
import type { SectionMeta } from './sections';

export function SettingsDialog({
  route,
  open,
  onClose,
}: {
  route: SettingsRoute;
  open: boolean;
  onClose: () => void;
}) {
  const auth = useAuth();
  const railRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<SettingsPage[]>([]);
  const isAdmin = auth.user?.role === 'admin';
  const needle = query.trim().toLowerCase();
  const matches = (label: string) => label.toLowerCase().includes(needle);
  const accountItems = ACCOUNT_ITEMS.filter((item) => matches(item.label));
  const adminItems = isAdmin ? ADMIN_ITEMS.filter((item) => matches(item.label)) : [];
  const matchCount = accountItems.length + adminItems.length;
  const filtered = needle.length > 0;
  const status = !filtered
    ? ''
    : matchCount === 0
      ? `No sections match “${query.trim()}”.`
      : `${matchCount} ${matchCount === 1 ? 'section matches' : 'sections match'} “${query.trim()}”.`;
  const restricted = route.group === 'admin' && !isAdmin;

  const push = useCallback((page: SettingsPage) => {
    setPages((current) => [...current, page]);
  }, []);
  const pop = useCallback(() => {
    setPages((current) => current.slice(0, -1));
  }, []);
  const pageControls = useMemo(() => ({ push, pop }), [push, pop]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  useEffect(() => {
    setPages([]);
  }, [route.group, route.section, open]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || rail.scrollWidth <= rail.clientWidth) return;
    const active = rail.querySelector('.settings-rail__link.is-active');
    active?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [route.group, route.section]);

  const railLink = (item: SectionMeta<string>, group: 'account' | 'admin') => {
    const Icon = item.icon;
    const active = route.group === group && route.section === item.id;
    const href =
      group === 'admin'
        ? adminTabHref(item.id as AdminTab)
        : accountSectionHref(item.id as AccountSection);
    return (
      <a
        key={`${group}:${item.id}`}
        href={href}
        className={cx('settings-rail__link', active && 'is-active')}
        aria-current={active ? 'page' : undefined}
        data-autofocus={active ? true : undefined}
      >
        <Icon className="settings-rail__icon" size={17} strokeWidth={1.7} aria-hidden="true" />
        <span>{item.label}</span>
      </a>
    );
  };

  const rail = (
    <div className="settings-rail" ref={railRef}>
      <div className="settings-rail__search">
        <Search size={15} strokeWidth={1.8} aria-hidden="true" />
        <input
          className="settings-rail__input"
          value={query}
          placeholder="Search settings"
          aria-label="Search settings"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p className="sr-only" role="status">
        {status}
      </p>
      <nav className="settings-rail__nav" aria-label="Settings sections">
        {accountItems.length > 0 ? (
          <div className="settings-rail__group">
            <p className="settings-rail__heading">Account</p>
            {accountItems.map((item) => railLink(item, 'account'))}
          </div>
        ) : null}
        {adminItems.length > 0 ? (
          <div className="settings-rail__group">
            <p className="settings-rail__heading">Administration</p>
            {adminItems.map((item) => railLink(item, 'admin'))}
          </div>
        ) : null}
        {filtered && matchCount === 0 ? (
          <p className="settings-rail__empty">No sections match “{query.trim()}”.</p>
        ) : null}
      </nav>
    </div>
  );

  const sectionBody = () => {
    if (restricted) {
      return (
        <div className="settings-note" role="alert">
          <p>Your account does not have permission to view this section.</p>
          <Button onClick={onClose}>Back to chat</Button>
        </div>
      );
    }
    if (route.group === 'admin') {
      return (
        <ErrorBoundary level="admin" resetKey={route.section}>
          {route.section === 'users' ? <AdminUsers /> : null}
          {route.section === 'providers' ? <AdminProviders /> : null}
          {route.section === 'models' ? <AdminModels /> : null}
          {route.section === 'settings' ? <AdminSettings /> : null}
          {route.section === 'maintenance' ? <AdminMaintenance /> : null}
          {route.section === 'audit' ? <AdminAudit /> : null}
        </ErrorBoundary>
      );
    }
    if (route.section === 'profile') return <AccountProfile />;
    if (route.section === 'preferences') return <AccountPreferences />;
    return <AccountSecurity />;
  };

  const page = pages.length > 0 ? pages[pages.length - 1] : null;
  const sectionTitle =
    route.group === 'admin' ? adminLabel(route.section) : accountLabel(route.section);
  const title = page ? page.title : sectionTitle;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      rail={rail}
      size="xl"
      className="modal--settings"
      closeLabel="Close settings"
      onBack={page ? pop : undefined}
      backLabel="Back"
    >
      <div
        className={cx('settings-panel', route.group === 'admin' && 'settings-panel--wide')}
        aria-label={title}
      >
        <SettingsPageContext.Provider value={pageControls}>
          <div className="settings-panel__screen" hidden={page !== null}>
            {sectionBody()}
          </div>
          {page ? <div className="settings-panel__screen">{page.content}</div> : null}
        </SettingsPageContext.Provider>
      </div>
    </Modal>
  );
}
