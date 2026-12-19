import { useTheme } from '../../state/theme';
import type { ThemePreference } from '../../state/theme';
import { SettingsGroup, SettingsSelectRow } from './SettingsList';

const THEME_LABELS: Record<ThemePreference, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

export function AccountPreferences() {
  const theme = useTheme();

  return (
    <SettingsGroup title="Appearance">
      <SettingsSelectRow
        label="Theme"
        value={theme.preference}
        onChange={(value) => theme.setPreference(value as ThemePreference)}
      >
        <option value="light">{THEME_LABELS.light}</option>
        <option value="dark">{THEME_LABELS.dark}</option>
        <option value="system">{THEME_LABELS.system}</option>
      </SettingsSelectRow>
    </SettingsGroup>
  );
}
