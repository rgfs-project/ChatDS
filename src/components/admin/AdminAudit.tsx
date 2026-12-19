import type { AdminAuditListDto } from '@shared/api';
import { RefreshCw } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime, formatRelativeTime } from '../../lib/format';
import { useNow } from '../../lib/useNow';
import { AdminError, AdminLoading, AdminSection } from './AdminShared';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

export function AdminAudit() {
  const resource = useResource<AdminAuditListDto>('/api/admin/audit');
  const now = useNow();
  const entries = resource.data?.entries ?? [];

  return (
    <AdminSection
      title="Audit log"
      description="Administrative actions recorded by the server. Entries are append-only."
      actions={
        <Button
          size="sm"
          leadingIcon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
          onClick={resource.reload}
        >
          Refresh
        </Button>
      }
    >
      {resource.status === 'loading' && !resource.data ? (
        <AdminLoading label="Loading audit log" rows={4} />
      ) : resource.status === 'error' && !resource.data ? (
        <AdminError error={resource.error} onRetry={resource.reload} />
      ) : entries.length === 0 ? (
        <p className="admin-empty">No audit entries yet.</p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table admin-table--audit">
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
                  <td className="admin-table__target">{entry.target}</td>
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
    </AdminSection>
  );
}
