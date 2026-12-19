import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, MapPin } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  FilterBar,
  SearchInput,
  Select,
  DataTable,
  StatusBadge,
  Modal,
  Input,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage } from '../../utils/format.js';

const EMPTY_FORM = {
  code: '',
  name: '',
  district: 'Indore',
  tehsil: '',
  state: 'Madhya Pradesh',
  pincode: '',
  distanceKm: '',
  travelMinutes: '',
  isActive: true,
};

export default function VillagesPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['admin:settings:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const query = useQuery({
    queryKey: ['master-villages', search, statusFilter],
    queryFn: () =>
      unwrap(
        api.get('/admin/master-data/villages', {
          params: {
            search: search || undefined,
            isActive: statusFilter || undefined,
          },
        })
      ),
  });

  const saveMut = useMutation({
    mutationFn: ({ id, payload }) =>
      id
        ? unwrap(api.patch(`/admin/master-data/villages/${id}`, payload))
        : unwrap(api.post('/admin/master-data/villages', payload)),
    onSuccess: () => {
      toast.success(editing ? 'Village updated' : 'Village added');
      setModalOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      qc.invalidateQueries({ queryKey: ['master-villages'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (row) => {
    setEditing(row);
    setForm({
      code: row.code || '',
      name: row.name || '',
      district: row.district || 'Indore',
      tehsil: row.tehsil || '',
      state: row.state || 'Madhya Pradesh',
      pincode: row.pincode || '',
      distanceKm: row.distanceKm !== null && row.distanceKm !== undefined ? String(row.distanceKm) : '',
      travelMinutes: row.travelMinutes !== null && row.travelMinutes !== undefined ? String(row.travelMinutes) : '',
      isActive: Boolean(row.isActive),
    });
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!form.code.trim() || !form.name.trim() || !form.district.trim()) {
      toast.error('Village code, name, and district are required');
      return;
    }
    saveMut.mutate({
      id: editing?.id || null,
      payload: {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        district: form.district.trim(),
        tehsil: form.tehsil.trim() || null,
        state: form.state.trim() || 'Madhya Pradesh',
        pincode: form.pincode.trim() || null,
        distanceKm: form.distanceKm === '' ? null : Number(form.distanceKm),
        travelMinutes: form.travelMinutes === '' ? null : Number(form.travelMinutes),
        isActive: form.isActive,
      },
    });
  };

  return (
    <div>
      <PageHeader
        title="Villages Master"
        subtitle="Manage served villages, districts, active status, and distance from the Dharti rental hub"
        actions={
          canWrite && (
            <Button icon={Plus} onClick={openCreate}>
              Add Village
            </Button>
          )
        }
      />

      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search village, code, district..." />
        <div className="w-40">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            placeholder="All Statuses"
            options={[
              { value: 'true', label: 'Active' },
              { value: 'false', label: 'Inactive' },
            ]}
          />
        </div>
      </FilterBar>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyIcon={MapPin}
          emptyTitle="No villages found"
          columns={[
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Village Name' },
            { key: 'district', label: 'District' },
            { key: 'tehsil', label: 'Tehsil', render: (r) => r.tehsil || '—' },
            { key: 'state', label: 'State' },
            { key: 'distanceKm', label: 'Distance (km)', align: 'right', render: (r) => (r.distanceKm !== null ? `${r.distanceKm} km` : '—') },
            { key: 'travelMinutes', label: 'Travel (min)', align: 'right', render: (r) => (r.travelMinutes !== null ? `${r.travelMinutes} min` : '—') },
            { key: 'farmerCount', label: 'Farmers', align: 'right' },
            { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
            ...(canWrite
              ? [
                  {
                    key: 'actions',
                    label: '',
                    align: 'right',
                    render: (r) => (
                      <Button variant="outline" size="sm" icon={Pencil} onClick={() => openEdit(r)}>
                        Edit
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => { setModalOpen(false); setEditing(null); setForm(EMPTY_FORM); }}
        title={editing ? `Edit Village — ${editing.name}` : 'Add Served Village'}
        description="Reuses the live shared villages and village_travel_times tables."
        footer={
          <>
            <Button variant="outline" onClick={() => { setModalOpen(false); setEditing(null); setForm(EMPTY_FORM); }}>
              Cancel
            </Button>
            <Button loading={saveMut.isPending} onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create Village'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Village Code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="VLG-IND-09" />
            <Input label="Village Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Simrol" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="District" required value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} />
            <Input label="Tehsil" value={form.tehsil} onChange={(e) => setForm({ ...form, tehsil: e.target.value })} />
            <Input label="State" required value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Pincode" value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} />
            <Input label="Distance from Hub (km)" type="number" step="0.1" value={form.distanceKm} onChange={(e) => setForm({ ...form, distanceKm: e.target.value })} />
            <Input label="Travel Buffer (min)" type="number" value={form.travelMinutes} onChange={(e) => setForm({ ...form, travelMinutes: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" className="accent-[#287A50]" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Active for new bookings & dispatch
          </label>
        </div>
      </Modal>
    </div>
  );
}
