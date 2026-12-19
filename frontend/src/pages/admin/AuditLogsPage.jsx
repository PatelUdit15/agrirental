import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap } from '../../services/api.js';
import {
  PageHeader,
  FilterBar,
  SearchInput,
  Select,
  DataTable,
  Pagination,
  StatusBadge,
  Drawer,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [selected, setSelected] = useState(null);

  const query = useQuery({
    queryKey: ['audit-logs', page, search, entityType],
    queryFn: () =>
      unwrap(
        api.get('/admin/audit-logs', {
          params: { page, limit: 25, search: search || undefined, entityType: entityType || undefined },
        })
      ),
  });

  return (
    <div>
      <PageHeader
        title="Audit Logs"
        subtitle="Immutable record of security, user, role, settings, and financial mutations"
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search action, entity, actor email..."
        />
        <div className="w-48">
          <Select
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
            placeholder="All Entities"
            options={[
              'User',
              'Role',
              'SystemSetting',
              'Invoice',
              'Payment',
              'Expense',
              'Payroll',
              'Loan',
              'EMIInstallment',
              'SubsidyClaim',
              'Notification',
              'NotificationTemplate',
            ].map((e) => ({ value: e, label: e }))}
          />
        </div>
      </FilterBar>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <>
          <DataTable
            loading={query.isLoading}
            data={query.data?.items || []}
            onRowClick={(row) => setSelected(row)}
            columns={[
              { key: 'createdAt', label: 'Timestamp (IST)', render: (r) => formatDateTimeIST(r.createdAt) },
              { key: 'action', label: 'Action', render: (r) => <StatusBadge status="INFO" label={r.action} tone="info" /> },
              { key: 'entityType', label: 'Entity' },
              { key: 'actorEmail', label: 'Actor', render: (r) => r.actorEmail || 'System' },
              { key: 'actorRole', label: 'Role', render: (r) => r.actorRole || '—' },
              { key: 'ipAddress', label: 'IP', render: (r) => r.ipAddress || '—' },
            ]}
          />
          <Pagination
            page={query.data?.pagination?.page || 1}
            totalPages={query.data?.pagination?.totalPages || 1}
            total={query.data?.pagination?.total || 0}
            limit={query.data?.pagination?.limit || 25}
            onPageChange={setPage}
          />
        </>
      )}

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.action || 'Audit Entry'}
        subtitle={`${selected?.entityType || ''} · ${formatDateTimeIST(selected?.createdAt)}`}
      >
        {selected && (
          <div className="space-y-4 text-[13px]">
            <div className="grid grid-cols-2 gap-3 rounded-btn border border-border bg-app-bg p-3">
              <div>
                <p className="text-muted">Actor</p>
                <p className="font-medium text-ink">{selected.actorEmail || 'System'}</p>
              </div>
              <div>
                <p className="text-muted">Role</p>
                <p className="font-medium text-ink">{selected.actorRole || '—'}</p>
              </div>
              <div>
                <p className="text-muted">Entity ID</p>
                <p className="font-mono text-[12px] text-ink">{selected.entityId || '—'}</p>
              </div>
              <div>
                <p className="text-muted">IP Address</p>
                <p className="font-mono text-[12px] text-ink">{selected.ipAddress || '—'}</p>
              </div>
            </div>
            <div>
              <p className="mb-1 font-semibold text-ink">Before Snapshot</p>
              <pre className="overflow-x-auto rounded-btn border border-border bg-app-bg p-3 text-[12px]">
                {JSON.stringify(selected.beforeData, null, 2)}
              </pre>
            </div>
            <div>
              <p className="mb-1 font-semibold text-ink">After Snapshot</p>
              <pre className="overflow-x-auto rounded-btn border border-border bg-app-bg p-3 text-[12px]">
                {JSON.stringify(selected.afterData, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
