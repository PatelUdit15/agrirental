import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Save,
  ShieldCheck,
  Lock,
  Check,
  Minus,
  RotateCcw,
  Users,
  Grid3X3,
  SlidersHorizontal,
} from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  LoadingSkeleton,
  ErrorState,
  StatusBadge,
  SearchInput,
  ConfirmDialog,
} from '../../components/shared/index.js';
import { extractErrorMessage } from '../../utils/format.js';

const MODULE_LABELS = {
  admin: 'Administration & Governance',
  finance: 'Finance, Billing & Khata',
  reports: 'Reports & Analytics',
  notifications: 'Notifications & Alerts',
  operator: 'Field Operations (Operator)',
};

const ACTION_BADGE_MAP = {
  read: { label: 'View', tone: 'info' },
  write: { label: 'Manage', tone: 'success' },
  reverse: { label: 'Reverse', tone: 'danger' },
  export: { label: 'Export', tone: 'warning' },
  send: { label: 'Send', tone: 'warning' },
  execute: { label: 'Execute', tone: 'success' },
  review: { label: 'Review', tone: 'info' },
};

const LOCKED_SUPER_ADMIN_PERMS = new Set([
  'admin:roles:read',
  'admin:roles:write',
  'admin:users:read',
  'admin:users:write',
]);

const PERMISSION_LABELS = {
  'admin:dashboard:read': 'Owner Dashboard & KPIs',
  'admin:users:read': 'View Staff Accounts',
  'admin:users:write': 'Manage Staff Accounts',
  'admin:roles:read': 'View Roles & Permissions',
  'admin:roles:write': 'Modify Role Permissions',
  'admin:settings:read': 'View Master Data & Policies',
  'admin:settings:write': 'Manage Master Data & Pricing',
  'admin:audit:read': 'View Audit Logs',
  'finance:dashboard:read': 'Accountant Dashboard',
  'finance:invoices:read': 'View Invoices',
  'finance:invoices:write': 'Create, Adjust & Cancel Invoices',
  'finance:payments:read': 'View Payments & Receipts',
  'finance:payments:write': 'Record, Confirm & Allocate Payments',
  'finance:payments:reverse': 'Reverse Confirmed Payments',
  'finance:khata:read': 'Digital Khata & Receivables',
  'finance:expenses:read': 'View Expenses',
  'finance:expenses:write': 'Record, Approve & Sync Expenses',
  'finance:payroll:read': 'View Operator Payroll',
  'finance:payroll:write': 'Process & Pay Payroll',
  'finance:loans:read': 'View Loans & EMI Schedules',
  'finance:loans:write': 'Create Loans & Pay EMIs',
  'finance:subsidies:read': 'View Subsidy Claims',
  'finance:subsidies:write': 'Manage & Record Subsidies',
  'finance:deposits:read': 'View Tool Deposits',
  'finance:deposits:write': 'Settle & Refund Deposits',
  'reports:read': 'View Reports & Analytics',
  'reports:export': 'Export Reports (CSV)',
  'notifications:read': 'View Notifications',
  'notifications:send': 'Send Notifications & Reminders',
  'notifications:templates:write': 'Manage Message Templates',
  'operator:jobs:read': 'View Assigned Field Jobs',
  'operator:jobs:execute': 'Execute Jobs & Record Work',
  'operator:jobs:review': 'Approve Hours, Downtime & Disputes',
};

function getPermissionTitle(code) {
  if (PERMISSION_LABELS[code]) return PERMISSION_LABELS[code];
  const parts = String(code || '').split(':');
  const body = parts.slice(1).join(' ').replace(/_/g, ' ');
  return body.replace(/\b\w/g, (ch) => ch.toUpperCase()) || code;
}

function getActionMeta(code) {
  const action = String(code || '').split(':').pop();
  return ACTION_BADGE_MAP[action] || { label: action || 'Access', tone: 'neutral' };
}

export default function RolesPage() {
  const { user } = useAuth();
  const canEdit = hasPermission(user, ['admin:roles:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [viewMode, setViewMode] = useState('configure'); // 'configure' | 'matrix'
  const [selectedRoleId, setSelectedRoleId] = useState(null);
  const [draftPerms, setDraftPerms] = useState(null);
  const [permSearch, setPermSearch] = useState('');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

  const query = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => unwrap(api.get('/admin/roles')),
  });

  const roles = query.data?.roles || [];
  const permissions = query.data?.permissions || [];

  const activeRole = useMemo(() => {
    if (!roles.length) return null;
    return roles.find((r) => r.id === selectedRoleId) || roles[0];
  }, [roles, selectedRoleId]);

  const savedSet = useMemo(() => new Set(activeRole?.permissions || []), [activeRole]);
  const currentSet = useMemo(
    () => new Set(draftPerms ?? activeRole?.permissions ?? []),
    [draftPerms, activeRole]
  );

  const diff = useMemo(() => {
    if (draftPerms === null) return { added: [], removed: [] };
    const added = [...currentSet].filter((c) => !savedSet.has(c));
    const removed = [...savedSet].filter((c) => !currentSet.has(c));
    return { added, removed };
  }, [draftPerms, currentSet, savedSet]);

  const hasUnsavedChanges = diff.added.length > 0 || diff.removed.length > 0;

  const groupedPerms = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    const map = {};
    for (const p of permissions) {
      const title = getPermissionTitle(p.code);
      if (
        q &&
        !title.toLowerCase().includes(q) &&
        !(p.description || '').toLowerCase().includes(q) &&
        !(MODULE_LABELS[p.module] || p.module).toLowerCase().includes(q)
      ) {
        continue;
      }
      if (!map[p.module]) map[p.module] = [];
      map[p.module].push({ ...p, title });
    }
    return map;
  }, [permissions, permSearch]);

  const allGroupedPerms = useMemo(() => {
    const map = {};
    for (const p of permissions) {
      if (!map[p.module]) map[p.module] = [];
      map[p.module].push({ ...p, title: getPermissionTitle(p.code) });
    }
    return map;
  }, [permissions]);

  const isLockedForRole = (code) =>
    activeRole?.code === 'SUPER_ADMIN' && LOCKED_SUPER_ADMIN_PERMS.has(code);

  const saveMut = useMutation({
    mutationFn: ({ id, permissionCodes }) =>
      unwrap(api.put(`/admin/roles/${id}/permissions`, { permissionCodes })),
    onSuccess: () => {
      toast.success(`Permissions updated for ${activeRole?.name || 'role'} and recorded in audit logs`);
      setDraftPerms(null);
      setConfirmSaveOpen(false);
      qc.invalidateQueries({ queryKey: ['admin-roles'] });
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err));
      setConfirmSaveOpen(false);
    },
  });

  const togglePerm = (code) => {
    if (!canEdit || isLockedForRole(code)) return;
    const next = new Set(currentSet);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setDraftPerms(Array.from(next));
  };

  const toggleModuleAll = (modulePerms, enableAll) => {
    if (!canEdit) return;
    const next = new Set(currentSet);
    for (const p of modulePerms) {
      if (enableAll) {
        next.add(p.code);
      } else if (!isLockedForRole(p.code)) {
        next.delete(p.code);
      }
    }
    setDraftPerms(Array.from(next));
  };

  const handleSelectRole = (role) => {
    setSelectedRoleId(role.id);
    setDraftPerms(null);
    setPermSearch('');
  };

  return (
    <div>
      <PageHeader
        title="Roles & Permissions"
        subtitle="Manage backend-enforced access control across all 7 Dharti ERP staff roles"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-btn border border-border bg-card p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('configure')}
                className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition-colors ${
                  viewMode === 'configure' ? 'bg-primary text-white' : 'text-ink hover:bg-app-bg'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Configure Role
              </button>
              <button
                type="button"
                onClick={() => setViewMode('matrix')}
                className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition-colors ${
                  viewMode === 'matrix' ? 'bg-primary text-white' : 'text-ink hover:bg-app-bg'
                }`}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
                Permission Matrix
              </button>
            </div>
            {viewMode === 'configure' && canEdit && hasUnsavedChanges && (
              <>
                <Button variant="outline" icon={RotateCcw} onClick={() => setDraftPerms(null)}>
                  Discard
                </Button>
                <Button icon={Save} loading={saveMut.isPending} onClick={() => setConfirmSaveOpen(true)}>
                  Save Changes ({diff.added.length + diff.removed.length})
                </Button>
              </>
            )}
          </div>
        }
      />

      {query.isLoading && <LoadingSkeleton rows={6} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {/* VIEW 1: ROLE CONFIGURATION */}
      {!query.isLoading && !query.isError && viewMode === 'configure' && activeRole && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Role Cards */}
          <div className="space-y-2.5 lg:col-span-4">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
              Staff Roles ({roles.length})
            </p>
            {roles.map((role) => {
              const isSelected = activeRole.id === role.id;
              const pct = permissions.length > 0 ? Math.round((role.permissions.length / permissions.length) * 100) : 0;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => handleSelectRole(role)}
                  className={`w-full rounded-card border p-4 text-left transition-colors ${
                    isSelected
                      ? 'border-primary bg-secondary/35 shadow-sm'
                      : 'border-border bg-card hover:bg-app-bg'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className={`h-4 w-4 shrink-0 ${isSelected ? 'text-primary' : 'text-muted'}`} />
                      <p className="font-semibold text-ink">{role.name}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-app-bg px-2 py-0.5 text-[11px] font-medium text-muted">
                      <Users className="h-3 w-3" />
                      {role.userCount}
                    </span>
                  </div>
                  {role.description && (
                    <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{role.description}</p>
                  )}
                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                      <span>{role.permissions.length} of {permissions.length} permissions</span>
                      <span>{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right: Permission Editor */}
          <div className="rounded-card border border-border bg-card p-5 lg:col-span-8">
            <div className="mb-4 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[18px] font-semibold text-ink">{activeRole.name}</h2>
                  {hasUnsavedChanges && (
                    <StatusBadge
                      status="WARNING"
                      label={`+${diff.added.length} / −${diff.removed.length} unsaved`}
                      tone="warning"
                    />
                  )}
                </div>
                <p className="mt-0.5 text-[13px] text-muted">
                  {currentSet.size} of {permissions.length} permissions enabled
                  {activeRole.code === 'SUPER_ADMIN'
                    ? ' · Core administration permissions are locked to prevent accidental lockout.'
                    : canEdit
                    ? ' · Changes take effect immediately and are recorded in Audit Logs.'
                    : ' · Read-only view (requires permission management access).'}
                </p>
              </div>
              <div className="w-full sm:w-64">
                <SearchInput
                  value={permSearch}
                  onChange={setPermSearch}
                  placeholder="Filter permissions..."
                />
              </div>
            </div>

            {Object.keys(groupedPerms).length === 0 ? (
              <p className="py-10 text-center text-[13px] text-muted">
                No permissions match &ldquo;{permSearch}&rdquo;.
              </p>
            ) : (
              <div className="space-y-6">
                {Object.entries(groupedPerms).map(([moduleName, perms]) => {
                  const enabledCount = perms.filter((p) => currentSet.has(p.code)).length;
                  const allEnabled = enabledCount === perms.length;
                  return (
                    <section key={moduleName}>
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[13px] font-semibold text-ink">
                            {MODULE_LABELS[moduleName] || moduleName}
                          </h3>
                          <span className="rounded-full bg-app-bg px-2 py-0.5 text-[11px] font-medium text-muted">
                            {enabledCount}/{perms.length}
                          </span>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => toggleModuleAll(perms, !allEnabled)}
                            className="text-[12px] font-medium text-primary hover:underline"
                          >
                            {allEnabled ? 'Clear module' : 'Enable all'}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {perms.map((p) => {
                          const checked = currentSet.has(p.code);
                          const locked = isLockedForRole(p.code);
                          const actionMeta = getActionMeta(p.code);
                          const changed = savedSet.has(p.code) !== checked;
                          return (
                            <label
                              key={p.code}
                              className={`flex items-start gap-3 rounded-btn border p-3 transition-colors ${
                                locked
                                  ? 'cursor-not-allowed border-primary/30 bg-secondary/20'
                                  : canEdit
                                  ? 'cursor-pointer'
                                  : 'cursor-default'
                              } ${
                                changed
                                  ? 'border-warning bg-[#fffbeb]'
                                  : checked
                                  ? 'border-primary/40 bg-secondary/25'
                                  : 'border-border bg-app-bg/40 hover:bg-app-bg'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!canEdit || locked}
                                onChange={() => togglePerm(p.code)}
                                className="mt-0.5 h-4 w-4 accent-[#287A50]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <p className="text-[13px] font-medium text-ink">{p.title}</p>
                                  <div className="inline-flex items-center gap-1">
                                    {locked && (
                                      <Lock className="h-3.5 w-3.5 text-primary" title="Locked core permission" />
                                    )}
                                    <StatusBadge
                                      status={actionMeta.tone.toUpperCase()}
                                      label={actionMeta.label}
                                      tone={actionMeta.tone}
                                    />
                                  </div>
                                </div>
                                <p className="mt-0.5 text-[12px] text-muted">{p.description}</p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: FULL PERMISSION MATRIX */}
      {!query.isLoading && !query.isError && viewMode === 'matrix' && (
        <div className="overflow-x-auto rounded-card border border-border bg-card">
          <table className="min-w-full divide-y divide-border text-[13px]">
            <thead>
              <tr className="bg-app-bg">
                <th className="sticky left-0 z-10 min-w-[260px] bg-app-bg px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-muted">
                  Capability / Module
                </th>
                {roles.map((role) => (
                  <th
                    key={role.id}
                    className="px-3 py-3 text-center text-[11px] font-semibold uppercase tracking-wide text-ink"
                  >
                    <div className="whitespace-nowrap">{role.name}</div>
                    <div className="mt-0.5 font-normal normal-case text-muted">{role.userCount} users</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {Object.entries(allGroupedPerms).map(([moduleName, perms]) => (
                <React.Fragment key={moduleName}>
                  <tr className="bg-secondary/20">
                    <td
                      colSpan={roles.length + 1}
                      className="px-4 py-2 text-[12px] font-semibold text-sidebar"
                    >
                      {MODULE_LABELS[moduleName] || moduleName}
                    </td>
                  </tr>
                  {perms.map((p) => {
                    const actionMeta = getActionMeta(p.code);
                    return (
                      <tr key={p.code} className="hover:bg-app-bg/60">
                        <td className="sticky left-0 bg-card px-4 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-ink">{p.title}</span>
                            <StatusBadge
                              status={actionMeta.tone.toUpperCase()}
                              label={actionMeta.label}
                              tone={actionMeta.tone}
                            />
                          </div>
                        </td>
                        {roles.map((role) => {
                          const has = role.permissions.includes(p.code);
                          return (
                            <td key={role.id} className="px-3 py-2.5 text-center">
                              {has ? (
                                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#dcfce7] text-success">
                                  <Check className="h-3.5 w-3.5" />
                                </span>
                              ) : (
                                <Minus className="mx-auto h-3.5 w-3.5 text-muted/40" />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Save Confirmation Dialog */}
      <ConfirmDialog
        open={confirmSaveOpen}
        onClose={() => setConfirmSaveOpen(false)}
        title={`Save Permissions — ${activeRole?.name || ''}`}
        message="Confirm updating backend RBAC permissions for this role. This change is logged immutably in Audit Logs."
        confirmLabel="Save Permissions"
        loading={saveMut.isPending}
        onConfirm={() => saveMut.mutate({ id: activeRole.id, permissionCodes: draftPerms })}
      >
        <div className="space-y-3 text-[13px]">
          {diff.added.length > 0 && (
            <div className="rounded-btn border border-success/25 bg-[#f0fdf4] p-3">
              <p className="mb-1 font-semibold text-success">Adding ({diff.added.length})</p>
              <ul className="list-disc space-y-0.5 pl-4 text-ink">
                {diff.added.map((c) => (
                  <li key={c}>{getPermissionTitle(c)}</li>
                ))}
              </ul>
            </div>
          )}
          {diff.removed.length > 0 && (
            <div className="rounded-btn border border-danger/25 bg-[#fef2f2] p-3">
              <p className="mb-1 font-semibold text-danger">Removing ({diff.removed.length})</p>
              <ul className="list-disc space-y-0.5 pl-4 text-ink">
                {diff.removed.map((c) => (
                  <li key={c}>{getPermissionTitle(c)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
