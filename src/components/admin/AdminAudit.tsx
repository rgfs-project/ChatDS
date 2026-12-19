import type { AdminAuditListDto } from '@shared/api';
import { RefreshCw } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime, formatRelativeTime } from '../../lib/format';
import { useNow } from '../../lib/useNow';
import { AdminError, AdminLoading } from './AdminShared';
import { Badge } from '../ui/Badge';
import { SettingsActionRow, SettingsGroup } from '../settings/SettingsList';

export function AdminAudit() {
  const resource = useResource<AdminAuditListDto>('/api/admin/audit');
  const now = useNow();
  const entries = resource.data?.entries ?? [];

  if (resource.status === 'loading' && !resource.data) {
    return <AdminLoading label="Loading audit log" rows={4} />;
  }
  if (resource.status === 'error' && !resource.data) {
    return <AdminError error={resource.error} onRetry={resource.reload} />;
  }

  return (
    <>
      <SettingsGroup footer="Administrative actions recorded by the server. Entries are append-only.">
        {entries.length === 0 ? (
          <div className="settings-row settings-row--muted">No audit entries yet.</div>
        ) : (
          <div className="settings-table-scroll">
            <table className="settings-table">
              <caption className="sr-only">Administrative audit log</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Action</th>
                  <th scope="col">Target</th>
                  <th scope="col">Outcome</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry, index) => (
                  <tr key={`${entry.at}-${entry.actor}-${entry.action}-${index}`}>
                    <td title={formatDateTime(entry.at)}>{formatRelativeTime(entry.at, now)}</td>
                    <td>{entry.actor}</td>
                    <td>
                      <code>{entry.action}</code>
                    </td>
                    <td className="settings-table__target">{entry.target}</td>
                    <td>
                      <Badge
                        tone={
                          entry.outcome === 'ok'
                            ? 'success'
                            : entry.outcome === 'denied'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {entry.outcome}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup>
        <SettingsActionRow
          label="Refresh"
          icon={
            <RefreshCw
              className="settings-row__icon"
              size={16}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          }
          onClick={resource.reload}
          loading={resource.status === 'loading'}
        />
      </SettingsGroup>
    </>
  );
}
