import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHeader, Button, LoadingSkeleton, ErrorState, StatusBadge } from '../../components/shared/index.js';
import { extractErrorMessage } from '../../utils/format.js';

export default function RolesPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [selectedRoleId, setSelectedRoleId] = useState(null);
  const [draftPerms, setDraftPerms] = useState(null);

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

  const currentSet = useMemo(() => {
    return new Set(draftPerms ?? activeRole?.permissions ?? []);
  }, [draftPerms, activeRole]);

  const groupedPerms = useMemo(() => {
    const map = {};
    for (const p of permissions) {
      if (!map[p.module]) map[p.module] = [];
      map[p.module].push(p);
    }
    return map;
  }, [permissions]);

  const saveMut = useMutation({
    mutationFn: ({ id, permissionCodes }) =>
      unwrap(api.put(`/admin/roles/${id}/permissions`, { permissionCodes })),
    onSuccess: () => {
      toast.success('Role permissions updated & audited');
      setDraftPerms(null);
      qc.invalidateQueries({ queryKey: ['admin-roles'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const togglePerm = (code) => {
    const next = new Set(currentSet);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setDraftPerms(Array.from(next));
  };

  return (
    <div>
      <PageHeader
        title="Roles & Permissions"
        subtitle="Configure backend-enforced RBAC permissions for all 7 Dharti ERP staff roles"
        actions={
          activeRole && draftPerms !== null ? (
            <Button
              icon={Save}
              loading={saveMut.isPending}
              onClick={() => saveMut.mutate({ id: activeRole.id, permissionCodes: draftPerms })}
            >
              Save Changes
            </Button>
          ) : null
        }
      />

      {query.isLoading && <LoadingSkeleton rows={6} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {!query.isLoading && activeRole && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-4">
            {roles.map((role) => (
              <button
                key={role.id}
                type="button"
                onClick={() => {
                  setSelectedRoleId(role.id);
                  setDraftPerms(null);
                }}
                className={`w-full rounded-card border p-4 text-left transition-colors ${
                  activeRole.id === role.id
                    ? 'border-primary bg-secondary/40'
                    : 'border-border bg-card hover:bg-app-bg'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-ink">{role.name}</p>
                  <StatusBadge status="INFO" label={`${role.userCount} users`} tone="info" />
                </div>
                <p className="mt-0.5 text-[12px] font-mono text-muted">{role.code}</p>
                {role.description && <p className="mt-1.5 text-[12px] text-muted">{role.description}</p>}
              </button>
            ))}
          </div>

          <div className="rounded-card border border-border bg-card p-card lg:col-span-8">
            <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
              <div>
                <h2 className="text-[16px] font-semibold text-ink">{activeRole.name} Permissions</h2>
                <p className="text-[12px] text-muted">
                  {currentSet.size} of {permissions.length} permissions enabled
                </p>
              </div>
              {draftPerms !== null && (
                <Button variant="ghost" size="sm" onClick={() => setDraftPerms(null)}>
                  Discard
                </Button>
              )}
            </div>

            <div className="space-y-5">
              {Object.entries(groupedPerms).map(([moduleName, perms]) => (
                <div key={moduleName}>
                  <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">
                    {moduleName}
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {perms.map((p) => {
                      const checked = currentSet.has(p.code);
                      return (
                        <label
                          key={p.code}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-btn border p-3 ${
                            checked ? 'border-primary/40 bg-secondary/25' : 'border-border bg-app-bg/40'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePerm(p.code)}
                            className="mt-0.5 h-4 w-4 accent-[#287A50]"
                          />
                          <div>
                            <p className="text-[13px] font-medium text-ink font-mono">{p.code}</p>
                            <p className="text-[12px] text-muted">{p.description}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
