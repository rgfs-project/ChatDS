import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminUserDto, AdminUserListDto, Role, UserStatus } from '@shared/api';
import { LIMITS } from '@shared/api';
import { KeyRound, Trash2 } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useAuth } from '../../state/auth';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatDateTime, formatRelativeTime } from '../../lib/format';
import { useNow } from '../../lib/useNow';
import { AdminError, AdminLoading, AdminSection } from './AdminShared';
import { Badge } from '../ui/Badge';
import { Button, IconButton } from '../ui/Button';
import { PasswordInput, SelectInput, TextInput } from '../ui/Input';
import { Modal } from '../ui/Modal';

interface CreateErrors {
  username?: string;
  password?: string;
}

export function AdminUsers() {
  const auth = useAuth();
  const toast = useToast();
  const now = useNow();
  const resource = useResource<AdminUserListDto>('/api/admin/users');
  const users = resource.data?.users ?? [];

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [createErrors, setCreateErrors] = useState<CreateErrors>({});
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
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

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors: CreateErrors = {};
    const cleanUsername = username.trim();
    if (cleanUsername.length < LIMITS.usernameMin || cleanUsername.length > LIMITS.usernameMax) {
      errors.username = `Use ${LIMITS.usernameMin}–${LIMITS.usernameMax} characters.`;
    }
    if (password.length < LIMITS.passwordMin) {
      errors.password = `Use at least ${LIMITS.passwordMin} characters.`;
    }
    setCreateErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setCreating(true);
    try {
      await api.createAdminUser(cleanUsername, password, role);
      toast.notify({ variant: 'success', message: `Created ${cleanUsername}.` });
      setUsername('');
      setPassword('');
      setRole('user');
      resource.reload();
    } catch (error) {
      setCreateErrors({ username: errorMessage(error) });
    } finally {
      setCreating(false);
    }
  };

  const updateUser = async (id: string, body: { role?: Role; status?: UserStatus }) => {
    setBusyId(id);
    setRowError(null);
    try {
      await api.updateAdminUser(id, body);
      resource.reload();
    } catch (error) {
      setRowError(errorMessage(error));
    } finally {
      setBusyId(null);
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
      resource.reload();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminSection
      title="Users"
      description="Create accounts, change roles, disable access, or reset passwords."
    >
      <div className="admin-create-card">
        <h3>Create a user</h3>
        <form className="admin-form-grid" onSubmit={(event) => void onCreate(event)}>
          <TextInput
            id="admin-create-username"
            label="Username"
            name="new-username"
            autoComplete="off"
            required
            value={username}
            error={createErrors.username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <PasswordInput
            label="Password"
            name="new-user-password"
            autoComplete="new-password"
            required
            value={password}
            hint={`At least ${LIMITS.passwordMin} characters.`}
            error={createErrors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <SelectInput
            label="Role"
            value={role}
            onChange={(event) => setRole(event.target.value === 'admin' ? 'admin' : 'user')}
          >
            <option value="user">User</option>
            <option value="admin">Administrator</option>
          </SelectInput>
          <div className="admin-form-grid__actions">
            <Button type="submit" variant="primary" loading={creating}>
              Create user
            </Button>
          </div>
        </form>
      </div>

      {resource.status === 'loading' && !resource.data ? (
        <AdminLoading label="Loading users" />
      ) : resource.status === 'error' && !resource.data ? (
        <AdminError error={resource.error} onRetry={resource.reload} />
      ) : users.length === 0 ? (
        <p className="admin-empty">No user accounts found.</p>
      ) : (
        <>
          {rowError ? (
            <p className="form-error" role="alert">
              {rowError}
            </p>
          ) : null}
          {resource.error ? (
            <p className="admin-inline-note" role="status">
              {errorMessage(resource.error)}{' '}
              <button type="button" className="text-button" onClick={resource.reload}>
                Retry
              </button>
            </p>
          ) : null}
          <div className="admin-table-scroll">
            <table className="admin-table">
              <caption className="sr-only">User accounts</caption>
              <thead>
                <tr>
                  <th scope="col">User</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Conversations</th>
                  <th scope="col">Created</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <span className="admin-user-name">{user.username}</span>
                      {auth.user?.id === user.id ? <Badge tone="accent">You</Badge> : null}
                    </td>
                    <td>
                      <label className="sr-only" htmlFor={`role-${user.id}`}>
                        Role for {user.username}
                      </label>
                      <select
                        id={`role-${user.id}`}
                        className="input select admin-table__select"
                        value={user.role}
                        disabled={busyId === user.id}
                        onChange={(event) =>
                          void updateUser(user.id, {
                            role: event.target.value === 'admin' ? 'admin' : 'user',
                          })
                        }
                      >
                        <option value="user">User</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </td>
                    <td>
                      <label className="sr-only" htmlFor={`status-${user.id}`}>
                        Status for {user.username}
                      </label>
                      <select
                        id={`status-${user.id}`}
                        className="input select admin-table__select"
                        value={user.status}
                        disabled={busyId === user.id}
                        onChange={(event) =>
                          void updateUser(user.id, {
                            status: event.target.value === 'disabled' ? 'disabled' : 'active',
                          })
                        }
                      >
                        <option value="active">Active</option>
                        <option value="disabled">Disabled</option>
                      </select>
                    </td>
                    <td>{user.conversationCount}</td>
                    <td title={formatDateTime(user.createdAt)}>
                      {formatRelativeTime(user.createdAt, now)}
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <IconButton
                          label={`Set password for ${user.username}`}
                          size="sm"
                          onClick={() => openPassword(user)}
                        >
                          <KeyRound size={15} strokeWidth={1.8} aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={`Delete ${user.username}`}
                          size="sm"
                          onClick={() => openDelete(user)}
                        >
                          <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
    </AdminSection>
  );
}
