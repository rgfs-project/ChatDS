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
      <SettingsGroup title="Account">
        <SettingsValueRow label="Username" value={user.username} />
        <SettingsValueRow label="Role" value={user.role === 'admin' ? 'Administrator' : 'Member'} />
      </SettingsGroup>

      <SettingsGroup title="Session">
        <SettingsActionRow
          label="Sign out"
          centered
          danger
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
