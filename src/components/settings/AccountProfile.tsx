import { LogOut } from 'lucide-react';
import { navigateToChat } from '../../lib/hashRoute';
import { useAuth } from '../../state/auth';
import { useToast } from '../../state/toast';
import { SettingsActionRow, SettingsGroup, SettingsValueRow } from './SettingsList';

export function AccountProfile() {
  const auth = useAuth();
  const toast = useToast();
  const user = auth.user;

  if (!user) return null;

  return (
    <>
      <SettingsGroup>
        <SettingsValueRow label="Username" value={user.username} />
        <SettingsValueRow label="Role" value={user.role === 'admin' ? 'Administrator' : 'Member'} />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsActionRow
          label="Sign out"
          danger
          icon={
            <LogOut className="settings-row__icon" size={16} strokeWidth={1.8} aria-hidden="true" />
          }
          onClick={() => {
            void auth.logout().then(() => {
              navigateToChat();
              toast.notify({ message: 'Signed out.' });
            });
          }}
        />
      </SettingsGroup>
    </>
  );
}
