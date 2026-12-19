import { useEffect, useState } from 'react';

export const ACCOUNT_SECTIONS = ['profile', 'preferences', 'security'] as const;

export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];

export const ADMIN_TABS = [
  'users',
  'providers',
  'models',
  'settings',
  'maintenance',
  'audit',
] as const;

export type AdminTab = (typeof ADMIN_TABS)[number];

export interface ChatRoute {
  name: 'chat';
}

export interface AccountRoute {
  name: 'settings';
  group: 'account';
  section: AccountSection;
}

export interface AdminRoute {
  name: 'settings';
  group: 'admin';
  section: AdminTab;
}

export type SettingsRoute = AccountRoute | AdminRoute;

export type AppRoute = ChatRoute | SettingsRoute;

export function isAccountSection(value: string): value is AccountSection {
  return (ACCOUNT_SECTIONS as readonly string[]).includes(value);
}

export function isAdminTab(value: string): value is AdminTab {
  return (ADMIN_TABS as readonly string[]).includes(value);
}

export function parseRoute(hash: string): AppRoute {
  const clean = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts[0] === 'admin') {
    const candidate = parts[1];
    return {
      name: 'settings',
      group: 'admin',
      section: candidate && isAdminTab(candidate) ? candidate : 'users',
    };
  }
  if (parts[0] === 'settings') {
    const candidate = parts[1];
    return {
      name: 'settings',
      group: 'account',
      section: candidate && isAccountSection(candidate) ? candidate : 'profile',
    };
  }
  return { name: 'chat' };
}

export function useHashRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() => parseRoute(window.location.hash));

  useEffect(() => {
    const update = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', update);
    update();
    return () => window.removeEventListener('hashchange', update);
  }, []);

  return route;
}

export function accountSectionHref(section: AccountSection): string {
  return `#/settings/${section}`;
}

export function adminTabHref(tab: AdminTab): string {
  return `#/admin/${tab}`;
}

export function settingsHref(route: SettingsRoute): string {
  return route.group === 'admin' ? adminTabHref(route.section) : accountSectionHref(route.section);
}

export function navigateToChat(): void {
  if (window.location.hash !== '#/' && window.location.hash !== '') {
    window.location.hash = '#/';
  }
}

export function navigateToSettings(section: AccountSection = 'profile'): void {
  const next = accountSectionHref(section);
  if (window.location.hash !== next) window.location.hash = next;
}

export function navigateToAdmin(tab: AdminTab = 'users'): void {
  const next = adminTabHref(tab);
  if (window.location.hash !== next) window.location.hash = next;
}
