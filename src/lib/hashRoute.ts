import { useEffect, useState } from 'react';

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

export interface AdminRoute {
  name: 'admin';
  tab: AdminTab;
}

export type AppRoute = ChatRoute | AdminRoute;

export function isAdminTab(value: string): value is AdminTab {
  return (ADMIN_TABS as readonly string[]).includes(value);
}

export function parseRoute(hash: string): AppRoute {
  const clean = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts[0] === 'admin') {
    const candidate = parts[1];
    return { name: 'admin', tab: candidate && isAdminTab(candidate) ? candidate : 'users' };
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

export function adminTabHref(tab: AdminTab): string {
  return `#/admin/${tab}`;
}

export function navigateToChat(): void {
  if (window.location.hash !== '#/' && window.location.hash !== '') {
    window.location.hash = '#/';
  }
}

export function navigateToAdmin(tab: AdminTab = 'users'): void {
  const next = adminTabHref(tab);
  if (window.location.hash !== next) window.location.hash = next;
}
