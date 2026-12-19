import { LogOut } from 'lucide-react';
import { navigateToChat } from '../../lib/hashRoute';
import { useAuth } from '../../state/auth';
import { useToast } from '../../state/toast';
import { Button } from '../ui/Button';
import { SettingsCard } from './SettingsCard';

export function AccountProfile() {
  const auth = useAuth();
  const toast = useToast();
  const user = auth.user;

  if (!user) return null;

  return (
    <>
      <SettingsCard title="Account details" description="How this account appears on this server.">
        <dl className="settings-facts">
          <div className="settings-facts__row">
            <dt>Username</dt>
            <dd>{user.username}</dd>
          </div>
          <div className="settings-facts__row">
            <dt>Role</dt>
            <dd>{user.role === 'admin' ? 'Administrator' : 'Member'}</dd>
          </div>
        </dl>
      </SettingsCard>

      <SettingsCard
        title="Session"
        description="This browser stays signed in until you sign out or the session expires."
      >
        <div className="settings-card__actions">
          <Button
            leadingIcon={<LogOut size={15} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => {
              void auth.logout().then(() => {
                navigateToChat();
                toast.notify({ message: 'Signed out.' });
              });
            }}
          >
            Sign out
          </Button>
        </div>
      </SettingsCard>
    </>
  );
}
