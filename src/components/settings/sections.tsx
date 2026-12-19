import {
  KeyRound,
  ListChecks,
  Monitor,
  Moon,
  ScrollText,
  Server,
  Settings,
  SlidersHorizontal,
  Sun,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import type { AccountSection, AdminTab, SettingsRoute } from '../../lib/hashRoute';

export interface SectionMeta<T extends string> {
  id: T;
  label: string;
  icon: typeof Users;
}

export const ACCOUNT_ITEMS: Array<SectionMeta<AccountSection>> = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'security', label: 'Security', icon: KeyRound },
];

export const ADMIN_ITEMS: Array<SectionMeta<AdminTab>> = [
  { id: 'users', label: 'Users', icon: Users },
  { id: 'providers', label: 'Providers', icon: Server },
  { id: 'models', label: 'Models', icon: ListChecks },
  { id: 'settings', label: 'Server settings', icon: Settings },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
  { id: 'audit', label: 'Audit log', icon: ScrollText },
];

export const THEME_ITEMS = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
] as const;

export function accountLabel(section: AccountSection): string {
  const match = ACCOUNT_ITEMS.find((item) => item.id === section);
  return match ? match.label : 'Settings';
}

export function settingsTitle(route: SettingsRoute): string {
  return route.group === 'admin' ? 'Administration' : accountLabel(route.section);
}
