import { useTheme } from '../../state/theme';
import { cx } from '../../lib/cn';
import { SettingsCard } from './SettingsCard';
import { THEME_ITEMS } from './sections';

export function AccountPreferences() {
  const theme = useTheme();

  return (
    <SettingsCard title="Theme" description="Select the theme for the user interface.">
      <fieldset className="settings-choice">
        <legend className="sr-only">Theme</legend>
        {THEME_ITEMS.map((item) => {
          const Icon = item.icon;
          const selected = theme.preference === item.id;
          return (
            <label
              key={item.id}
              className={cx('settings-choice__option', selected && 'is-selected')}
            >
              <input
                type="radio"
                name="theme"
                value={item.id}
                className="settings-choice__input"
                checked={selected}
                onChange={() => theme.setPreference(item.id)}
              />
              <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
              <span>{item.label}</span>
            </label>
          );
        })}
      </fieldset>
    </SettingsCard>
  );
}
