import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

export interface SettingsPage {
  title: string;
  content: ReactNode;
}

export interface SettingsPageControls {
  push: (page: SettingsPage) => void;
  pop: () => void;
}

export const SettingsPageContext = createContext<SettingsPageControls | null>(null);

export function useSettingsPages(): SettingsPageControls {
  const controls = useContext(SettingsPageContext);
  if (!controls) {
    throw new Error('Settings sub-pages are only available inside the settings dialog.');
  }
  return controls;
}
