import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminUserDto, AdminUserListDto, Role, UserStatus } from '@shared/api';
import { LIMITS } from '@shared/api';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useAuth } from '../../state/auth';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { AdminError, AdminLoading } from './AdminShared';
import { Button } from '../ui/Button';
import { PasswordInput, SelectInput, TextInput } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { useSettingsPages } from '../settings/SettingsPageContext';
import {
  SettingsActionRow,
  SettingsActions,
  SettingsGroup,
  SettingsNavRow,
  SettingsPanelNote,
  SettingsSelectRow,
  SettingsToggleRow,
} from '../settings/SettingsList';

function roleLabel(role: Role): string {
  return role === 'admin' ? 'Administrator' : 'Member';
}

function NewUserForm({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanUsername = username.trim();
    let invalid = false;
    if (cleanUsername.length < LIMITS.usernameMin || cleanUsername.length > LIMITS.usernameMax) {
      setUsernameError(`Use ${LIMITS.usernameMin}–${LIMITS.usernameMax} characters.`);
      invalid = true;
    } else {
      setUsernameError(null);
    }
    if (password.length < LIMITS.passwordMin) {
      setPasswordError(`Use at least ${LIMITS.passwordMin} characters.`);
      invalid = true;
    } else {
      setPasswordError(null);
    }
    if (invalid) return;

    setCreating(true);
    setFormError(null);
    try {
      await api.createAdminUser(cleanUsername, password, role);
      toast.notify({ variant: 'success', message: `Created ${cleanUsername}.` });
      onCreated();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <SettingsGroup>
        <div className="settings-form">
          <TextInput
            label="Username"
            name="new-username"
            autoComplete="off"
            required
            value={username}
            error={usernameError}
            data-autofocus
            onChange={(event) => setUsername(event.target.value)}
          />
          <PasswordInput
            label="Password"
            name="new-user-password"
            autoComplete="new-password"
            required
            value={password}
            hint={`At least ${LIMITS.passwordMin} characters.`}
            error={passwordError}
            onChange={(event) => setPassword(event.target.value)}
          />
          <SelectInput
            label="Role"
            value={role}
            onChange={(event) => setRole(event.target.value === 'admin' ? 'admin' : 'user')}
          >
            <option value="user">Member</option>
            <option value="admin">Administrator</option>
          </SelectInput>
        </div>
      </SettingsGroup>
      {formError ? <SettingsPanelNote tone="error">{formError}</SettingsPanelNote> : null}
      <SettingsActions>
        <Button type="submit" variant="primary" loading={creating}>
          Create user
        </Button>
      </SettingsActions>
    </form>
  );
}

function UserDetail({
  user,
  onUpdate,
  onSetPassword,
  onDelete,
}: {
  user: AdminUserDto;
  onUpdate: (id: string, body: { role?: Role; status?: UserStatus }) => Promise<void>;
  onSetPassword: (user: AdminUserDto) => void;
  onDelete: (user: AdminUserDto) => void;
}) {
  const [role, setRole] = useState<Role>(user.role);
  const [status, setStatus] = useState<UserStatus>(user.status);
  const [busy, setBusy] = useState(false);

  const apply = async (body: { role?: Role; status?: UserStatus }) => {
    setBusy(true);
    try {
      await onUpdate(user.id, body);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingsGroup>
        <SettingsSelectRow
          label="Role"
          value={role}
          disabled={busy}
          onChange={(value) => {
            const nextRole: Role = value === 'admin' ? 'admin' : 'user';
            setRole(nextRole);
            void apply({ role: nextRole });
          }}
        >
          <option value="user">Member</option>
          <option value="admin">Administrator</option>
        </SettingsSelectRow>
        <SettingsToggleRow
          label="Allow sign-in"
          detail="A disabled account keeps its conversations but cannot sign in."
          checked={status === 'active'}
          disabled={busy}
          onChange={(checked) => {
            const nextStatus: UserStatus = checked ? 'active' : 'disabled';
            setStatus(nextStatus);
            void apply({ status: nextStatus });
          }}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsNavRow label="Set password…" onClick={() => onSetPassword(user)} />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsActionRow
          label="Delete user…"
          danger
          icon={
            <Trash2 className="settings-row__icon" size={16} strokeWidth={1.8} aria-hidden="true" />
          }
          onClick={() => onDelete(user)}
        />
      </SettingsGroup>
    </>
  );
}

export function AdminUsers() {
  const auth = useAuth();
  const toast = useToast();
  const { push, pop } = useSettingsPages();
  const resource = useResource<AdminUserListDto>('/api/admin/users');
  const users = resource.data?.users ?? [];
  const [rowError, setRowError] = useState<string | null>(null);

  const [passwordUser, setPasswordUser] = useState<AdminUserDto | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [deleteUser, setDeleteUser] = useState<AdminUserDto | null>(null);
  const [confirmUsername, setConfirmUsername] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const updateUser = async (id: string, body: { role?: Role; status?: UserStatus }) => {
    setRowError(null);
    try {
      await api.updateAdminUser(id, body);
      resource.reload();
    } catch (error) {
      setRowError(errorMessage(error));
    }
  };

  const openPassword = (user: AdminUserDto) => {
    setPasswordUser(user);
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
  };

  const savePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!passwordUser) return;
    if (newPassword.length < LIMITS.passwordMin) {
      setPasswordError(`Use at least ${LIMITS.passwordMin} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }
    setSavingPassword(true);
    setPasswordError(null);
    try {
      await api.updateAdminUser(passwordUser.id, { password: newPassword });
      toast.notify({
        variant: 'success',
        message: `Password changed for ${passwordUser.username}. Their sessions were revoked.`,
      });
      setPasswordUser(null);
    } catch (error) {
      setPasswordError(errorMessage(error));
    } finally {
      setSavingPassword(false);
    }
  };

  const openDelete = (user: AdminUserDto) => {
    setDeleteUser(user);
    setConfirmUsername('');
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteUser) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteAdminUser(deleteUser.id, confirmUsername);
      toast.notify({ variant: 'success', message: `Deleted ${deleteUser.username}.` });
      setDeleteUser(null);
      pop();
      resource.reload();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      {resource.status === 'loading' && !resource.data ? (
        <AdminLoading label="Loading users" />
      ) : resource.status === 'error' && !resource.data ? (
        <AdminError error={resource.error} onRetry={resource.reload} />
      ) : (
        <>
          {rowError ? <SettingsPanelNote tone="error">{rowError}</SettingsPanelNote> : null}
          {resource.error ? (
            <SettingsPanelNote>
              {errorMessage(resource.error)}{' '}
              <button type="button" className="text-button" onClick={resource.reload}>
                Retry
              </button>
            </SettingsPanelNote>
          ) : null}
          <SettingsGroup footer="Create accounts, change roles, disable access, or reset passwords.">
            {users.length === 0 ? (
              <div className="settings-row settings-row--muted">No user accounts found.</div>
            ) : (
              users.map((user) => (
                <SettingsNavRow
                  key={user.id}
                  label={user.username}
                  detail={`${roleLabel(user.role)} · ${
                    user.status === 'active' ? 'Active' : 'Disabled'
                  }${auth.user?.id === user.id ? ' · You' : ''}`}
                  value={`${user.conversationCount} ${
                    user.conversationCount === 1 ? 'chat' : 'chats'
                  }`}
                  onClick={() =>
                    push({
                      title: user.username,
                      content: (
                        <UserDetail
                          user={user}
                          onUpdate={updateUser}
                          onSetPassword={openPassword}
                          onDelete={openDelete}
                        />
                      ),
                    })
                  }
                />
              ))
            )}
          </SettingsGroup>

          <SettingsGroup>
            <SettingsActionRow
              label="Add user…"
              icon={
                <Plus
                  className="settings-row__icon"
                  size={16}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              }
              onClick={() =>
                push({
                  title: 'New user',
                  content: (
                    <NewUserForm
                      onCreated={() => {
                        pop();
                        resource.reload();
                      }}
                    />
                  ),
                })
              }
            />
          </SettingsGroup>
        </>
      )}

      <Modal
        open={passwordUser !== null}
        onClose={() => setPasswordUser(null)}
        title={passwordUser ? `Set password for ${passwordUser.username}` : 'Set password'}
        description="The user's existing sessions are revoked immediately."
        size="sm"
        footer={
          <div className="modal__actions">
            <Button onClick={() => setPasswordUser(null)} disabled={savingPassword}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="admin-set-password"
              variant="primary"
              loading={savingPassword}
            >
              Set password
            </Button>
          </div>
        }
      >
        <form
          id="admin-set-password"
          className="form-stack"
          onSubmit={(event) => void savePassword(event)}
        >
          <PasswordInput
            label="New password"
            name="admin-new-password"
            autoComplete="new-password"
            required
            value={newPassword}
            data-autofocus
            hint={`At least ${LIMITS.passwordMin} characters.`}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <PasswordInput
            label="Confirm new password"
            name="admin-confirm-password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
          {passwordError ? (
            <p className="form-error" role="alert">
              {passwordError}
            </p>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={deleteUser !== null}
        onClose={() => setDeleteUser(null)}
        title={deleteUser ? `Delete ${deleteUser.username}?` : 'Delete user'}
        description="This permanently deletes the account and every conversation, attachment, and session it owns."
        size="sm"
        footer={
          <div className="modal__actions">
            <Button onClick={() => setDeleteUser(null)} disabled={deleting} data-autofocus>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              disabled={!deleteUser || confirmUsername !== deleteUser.username}
              onClick={() => void confirmDelete()}
            >
              Delete user
            </Button>
          </div>
        }
      >
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (deleteUser && confirmUsername === deleteUser.username) void confirmDelete();
          }}
        >
          <TextInput
            label="Type the username to confirm"
            value={confirmUsername}
            autoComplete="off"
            spellCheck={false}
            placeholder={deleteUser?.username}
            onChange={(event) => setConfirmUsername(event.target.value)}
          />
          {deleteError ? (
            <p className="form-error" role="alert">
              {deleteError}
            </p>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
