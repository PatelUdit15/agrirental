import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus, KeyRound, Power } from 'lucide-react';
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

export default function UsersPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', roleCode: 'ACCOUNTANT' });

  const [resetTarget, setResetTarget] = useState(null);
  const [resetPassword, setResetPassword] = useState('');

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
      setCreateOpen(false);
      setForm({ name: '', email: '', phone: '', password: '', roleCode: 'ACCOUNTANT' });
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, isActive }) => unwrap(api.patch(`/admin/users/${id}/status`, { isActive })),
    onSuccess: () => {
      toast.success('User status updated');
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const roleMut = useMutation({
    mutationFn: ({ id, roleCode }) => unwrap(api.patch(`/admin/users/${id}`, { roleCode })),
    onSuccess: () => {
      toast.success('Role updated');
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const resetMut = useMutation({
    mutationFn: ({ id, newPassword }) =>
      unwrap(api.post(`/admin/users/${id}/reset-password`, { newPassword, mustChangePassword: true })),
    onSuccess: () => {
      toast.success('Password reset successfully; active sessions revoked.');
      setResetTarget(null);
      setResetPassword('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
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
                    onChange={(e) => roleMut.mutate({ id: row.id, roleCode: e.target.value })}
                    className="h-8 rounded-btn border border-border bg-card px-2 text-[13px] text-ink"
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
                      onClick={() => toggleMut.mutate({ id: row.id, isActive: !row.isActive })}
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
        onClose={() => setCreateOpen(false)}
        title="Create Staff Account"
        description="User shares the single Dharti ERP /login screen with role-based permissions."
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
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
                if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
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
        onClose={() => setResetTarget(null)}
        title={`Reset Password — ${resetTarget?.name || ''}`}
        description="This will revoke all existing refresh sessions for this user."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button
              loading={resetMut.isPending}
              onClick={() => resetMut.mutate({ id: resetTarget.id, newPassword: resetPassword })}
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
    </div>
  );
}
