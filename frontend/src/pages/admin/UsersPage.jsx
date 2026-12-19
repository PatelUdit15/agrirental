import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus, KeyRound, Power, ShieldOff, History } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  FilterBar,
  SearchInput,
  Select,
  DataTable,
  Pagination,
  StatusBadge,
  Modal,
  Drawer,
  ConfirmDialog,
  Input,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST, humanizeEnum } from '../../utils/format.js';

const ROLE_OPTIONS = [
  'SUPER_ADMIN',
  'ACCOUNTANT',
  'BOOKING_MANAGER',
  'FLEET_MANAGER',
  'OPERATOR',
  'INVENTORY_MANAGER',
  'MECHANIC',
].map((code) => ({ value: code, label: humanizeEnum(code) }));

const INITIAL_CREATE_FORM = { name: '', email: '', phone: '', password: '', roleCode: 'ACCOUNTANT' };

export default function UsersPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_CREATE_FORM });

  const [resetTarget, setResetTarget] = useState(null);
  const [resetPassword, setResetPassword] = useState('');
  const [activityTarget, setActivityTarget] = useState(null);
  const [statusConfirmTarget, setStatusConfirmTarget] = useState(null);
  const [roleConfirmTarget, setRoleConfirmTarget] = useState(null);

  const isStrongPassword = (pwd) =>
    pwd.length >= 8 && /[A-Z]/.test(pwd) && /[a-z]/.test(pwd) && /[0-9]/.test(pwd);

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm({ ...INITIAL_CREATE_FORM });
  };

  const closeResetModal = () => {
    setResetTarget(null);
    setResetPassword('');
  };

  const usersQuery = useQuery({
    queryKey: ['admin-users', page, search, roleFilter, statusFilter],
    queryFn: () =>
      unwrap(
        api.get('/admin/users', {
          params: { page, limit: 15, search: search || undefined, role: roleFilter || undefined, isActive: statusFilter || undefined },
        })
      ),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/admin/users', payload)),
    onSuccess: () => {
      toast.success('Staff account created');
      closeCreateModal();
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, isActive }) => unwrap(api.patch(`/admin/users/${id}/status`, { isActive })),
    onSuccess: () => {
      toast.success('User status updated');
      setStatusConfirmTarget(null);
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const roleMut = useMutation({
    mutationFn: ({ id, roleCode }) => unwrap(api.patch(`/admin/users/${id}`, { roleCode })),
    onSuccess: () => {
      toast.success('Role updated');
      setRoleConfirmTarget(null);
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const resetMut = useMutation({
    mutationFn: ({ id, newPassword }) =>
      unwrap(api.post(`/admin/users/${id}/reset-password`, { newPassword, mustChangePassword: true })),
    onSuccess: () => {
      toast.success('Password reset successfully; active sessions revoked.');
      closeResetModal();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const revokeMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/admin/users/${id}/revoke-sessions`)),
    onSuccess: (res) => {
      toast.success(`Revoked ${res.revokedSessions} active session(s)`);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const activityQuery = useQuery({
    queryKey: ['admin-user-activity', activityTarget?.id],
    queryFn: () => unwrap(api.get(`/admin/users/${activityTarget.id}/activity`)),
    enabled: Boolean(activityTarget?.id),
  });

  return (
    <div>
      <PageHeader
        title="Staff Users"
        subtitle="Manage all staff accounts, role assignments, account status, and password resets"
        actions={
          <Button icon={UserPlus} onClick={() => setCreateOpen(true)}>
            Add Staff User
          </Button>
        }
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search name, email, code..."
        />
        <div className="w-48">
          <Select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            placeholder="All Roles"
            options={ROLE_OPTIONS}
          />
        </div>
        <div className="w-40">
          <Select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            placeholder="All Statuses"
            options={[
              { value: 'true', label: 'Active' },
              { value: 'false', label: 'Inactive' },
            ]}
          />
        </div>
      </FilterBar>

      {usersQuery.isError ? (
        <ErrorState message={extractErrorMessage(usersQuery.error)} onRetry={() => usersQuery.refetch()} />
      ) : (
        <>
          <DataTable
            loading={usersQuery.isLoading}
            data={usersQuery.data?.items || []}
            columns={[
              { key: 'employeeCode', label: 'Code' },
              { key: 'name', label: 'Name' },
              { key: 'email', label: 'Email' },
              {
                key: 'role',
                label: 'Role',
                render: (row) => (
                  <select
                    value={row.role}
                    disabled={roleMut.isPending && roleMut.variables?.id === row.id}
                    onChange={(e) => {
                      const nextRole = e.target.value;
                      if (nextRole !== row.role) {
                        setRoleConfirmTarget({ user: row, roleCode: nextRole });
                      }
                    }}
                    className="h-8 rounded-btn border border-border bg-card px-2 text-[13px] text-ink disabled:opacity-50"
                  >
                    {ROLE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ),
              },
              {
                key: 'isActive',
                label: 'Status',
                render: (row) => <StatusBadge status={row.isActive ? 'ACTIVE' : 'INACTIVE'} />,
              },
              {
                key: 'lastLoginAt',
                label: 'Last Login (IST)',
                render: (row) => formatDateTimeIST(row.lastLoginAt),
              },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (row) => (
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={History}
                      onClick={() => setActivityTarget(row)}
                    >
                      Activity
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={ShieldOff}
                      loading={revokeMut.isPending && revokeMut.variables === row.id}
                      onClick={() => revokeMut.mutate(row.id)}
                    >
                      Revoke
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      icon={KeyRound}
                      onClick={() => {
                        setResetTarget(row);
                        setResetPassword('');
                      }}
                    >
                      Reset
                    </Button>
                    <Button
                      variant={row.isActive ? 'ghost' : 'secondary'}
                      size="sm"
                      icon={Power}
                      loading={toggleMut.isPending && toggleMut.variables?.id === row.id}
                      onClick={() => setStatusConfirmTarget(row)}
                    >
                      {row.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                ),
              },
            ]}
          />
          <Pagination
            page={usersQuery.data?.pagination?.page || 1}
            totalPages={usersQuery.data?.pagination?.totalPages || 1}
            total={usersQuery.data?.pagination?.total || 0}
            limit={usersQuery.data?.pagination?.limit || 15}
            onPageChange={setPage}
          />
        </>
      )}

      {/* Create User Modal */}
      <Modal
        open={createOpen}
        onClose={closeCreateModal}
        title="Create Staff Account"
        description="User shares the single Dharti ERP /login screen with role-based permissions."
        footer={
          <>
            <Button variant="outline" onClick={closeCreateModal} disabled={createMut.isPending}>
              Cancel
            </Button>
            <Button
              loading={createMut.isPending}
              onClick={() => {
                const name = form.name.trim();
                const email = form.email.trim();
                const password = form.password;
                if (name.length < 2) {
                  toast.error('Name must be at least 2 characters');
                  return;
                }
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                  toast.error('Please enter a valid email address');
                  return;
                }
                if (!isStrongPassword(password)) {
                  toast.error('Password must be at least 8 characters and include uppercase, lowercase, and a digit');
                  return;
                }
                createMut.mutate({
                  ...form,
                  name,
                  email,
                  phone: form.phone.trim() || null,
                });
              }}
            >
              Create Account
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Full Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Select
              label="Assigned Role"
              required
              value={form.roleCode}
              onChange={(e) => setForm({ ...form, roleCode: e.target.value })}
              options={ROLE_OPTIONS}
            />
          </div>
          <Input
            label="Initial Password"
            type="password"
            required
            helperText="Min 8 chars, include upper, lower, and a digit."
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </div>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={closeResetModal}
        title={`Reset Password — ${resetTarget?.name || ''}`}
        description="This will revoke all existing refresh sessions for this user."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closeResetModal} disabled={resetMut.isPending}>
              Cancel
            </Button>
            <Button
              loading={resetMut.isPending}
              onClick={() => {
                if (!isStrongPassword(resetPassword)) {
                  toast.error('Password must be at least 8 characters and include uppercase, lowercase, and a digit');
                  return;
                }
                resetMut.mutate({ id: resetTarget.id, newPassword: resetPassword });
              }}
            >
              Reset Password
            </Button>
          </>
        }
      >
        <Input
          label="New Temporary Password"
          type="password"
          required
          helperText="Min 8 chars, uppercase, lowercase, and digit."
          value={resetPassword}
          onChange={(e) => setResetPassword(e.target.value)}
        />
      </Modal>

      {/* Deactivate / Activate Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(statusConfirmTarget)}
        onClose={() => setStatusConfirmTarget(null)}
        title={statusConfirmTarget?.isActive ? `Deactivate ${statusConfirmTarget?.name || 'User'}?` : `Activate ${statusConfirmTarget?.name || 'User'}?`}
        message={
          statusConfirmTarget?.isActive
            ? 'This will block login access for this staff account until reactivated.'
            : 'This will restore login access for this staff account.'
        }
        variant={statusConfirmTarget?.isActive ? 'danger' : 'primary'}
        confirmLabel={statusConfirmTarget?.isActive ? 'Deactivate' : 'Activate'}
        loading={toggleMut.isPending}
        onConfirm={() => toggleMut.mutate({ id: statusConfirmTarget.id, isActive: !statusConfirmTarget.isActive })}
      />

      {/* Role Change Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(roleConfirmTarget)}
        onClose={() => setRoleConfirmTarget(null)}
        title={`Change Role for ${roleConfirmTarget?.user?.name || 'User'}?`}
        message={
          roleConfirmTarget
            ? `Reassign role from ${humanizeEnum(roleConfirmTarget.user.role)} to ${humanizeEnum(roleConfirmTarget.roleCode)}? This immediately changes their ERP permissions.`
            : ''
        }
        variant="primary"
        confirmLabel="Confirm Role Change"
        loading={roleMut.isPending}
        onConfirm={() => roleMut.mutate({ id: roleConfirmTarget.user.id, roleCode: roleConfirmTarget.roleCode })}
      />

      {/* Activity Drawer */}
      <Drawer
        open={Boolean(activityTarget)}
        onClose={() => setActivityTarget(null)}
        title={`Activity — ${activityTarget?.name || ''}`}
        subtitle={activityTarget?.email || ''}
      >
        <DataTable
          loading={activityQuery.isLoading}
          data={activityQuery.data?.activity || []}
          emptyTitle="No recorded actions yet"
          columns={[
            { key: 'createdAt', label: 'Timestamp (IST)', render: (r) => formatDateTimeIST(r.createdAt) },
            { key: 'action', label: 'Action', render: (r) => <StatusBadge status="INFO" label={r.action} tone="info" /> },
            { key: 'entityType', label: 'Entity' },
            { key: 'module', label: 'Module', render: (r) => r.module || '—' },
          ]}
        />
      </Drawer>
    </div>
  );
}
