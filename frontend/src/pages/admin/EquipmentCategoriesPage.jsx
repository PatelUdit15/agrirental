import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Layers } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  DataTable,
  StatusBadge,
  Modal,
  Input,
  Select,
  Textarea,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatINR, humanizeEnum } from '../../utils/format.js';

const CATEGORIES = ['HEAVY_MACHINE', 'ATTACHMENT', 'PORTABLE_TOOL'];
const EMPTY_FORM = {
  code: '',
  name: '',
  category: 'HEAVY_MACHINE',
  defaultIntervalHrs: '',
  requiresOperator: true,
  defaultDailyRate: '',
  defaultDeposit: '',
  description: '',
  isActive: true,
};

export default function EquipmentCategoriesPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['admin:settings:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const query = useQuery({
    queryKey: ['master-equipment-categories'],
    queryFn: () => unwrap(api.get('/admin/master-data/equipment-categories')),
  });

  const saveMut = useMutation({
    mutationFn: ({ id, payload }) =>
      id
        ? unwrap(api.patch(`/admin/master-data/equipment-categories/${id}`, payload))
        : unwrap(api.post('/admin/master-data/equipment-categories', payload)),
    onSuccess: () => {
      toast.success(editing ? 'Equipment category updated' : 'Equipment category added');
      setModalOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      qc.invalidateQueries({ queryKey: ['master-equipment-categories'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  return (
    <div>
      <PageHeader
        title="Equipment Categories"
        subtitle="Admin configuration over shared equipment_types — physical tractors, attachments, and tools remain managed in Fleet / Inventory"
        actions={
          canWrite && (
            <Button icon={Plus} onClick={() => { setEditing(null); setForm(EMPTY_FORM); setModalOpen(true); }}>
              Add Category
            </Button>
          )
        }
      />

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyIcon={Layers}
          emptyTitle="No equipment categories configured"
          columns={[
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Category Name' },
            { key: 'category', label: 'Class', render: (r) => <StatusBadge status="INFO" label={humanizeEnum(r.category)} tone="info" /> },
            { key: 'requiresOperator', label: 'Needs Operator', render: (r) => (r.requiresOperator ? 'Yes' : 'No') },
            { key: 'defaultIntervalHrs', label: 'Service Interval', align: 'right', render: (r) => (r.defaultIntervalHrs ? `${Number(r.defaultIntervalHrs)} hrs` : '—') },
            { key: 'defaultDailyRate', label: 'Default Daily Rate', align: 'right', render: (r) => (r.defaultDailyRate ? formatINR(r.defaultDailyRate) : '—') },
            { key: 'defaultDeposit', label: 'Default Deposit', align: 'right', render: (r) => (r.defaultDeposit ? formatINR(r.defaultDeposit) : '—') },
            { key: 'equipmentCount', label: 'Physical Units', align: 'right', render: (r) => r._count?.equipment ?? 0 },
            { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
            ...(canWrite
              ? [
                  {
                    key: 'actions',
                    label: '',
                    align: 'right',
                    render: (r) => (
                      <Button
                        variant="outline"
                        size="sm"
                        icon={Pencil}
                        onClick={() => {
                          setEditing(r);
                          setForm({
                            code: r.code,
                            name: r.name,
                            category: r.category,
                            defaultIntervalHrs: r.defaultIntervalHrs !== null ? String(r.defaultIntervalHrs) : '',
                            requiresOperator: Boolean(r.requiresOperator),
                            defaultDailyRate: r.defaultDailyRate !== null ? String(r.defaultDailyRate) : '',
                            defaultDeposit: r.defaultDeposit !== null ? String(r.defaultDeposit) : '',
                            description: r.description || '',
                            isActive: Boolean(r.isActive),
                          });
                          setModalOpen(true);
                        }}
                      >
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
        title={editing ? `Edit Category — ${editing.name}` : 'Add Equipment Category'}
        footer={
          <>
            <Button variant="outline" onClick={() => { setModalOpen(false); setEditing(null); setForm(EMPTY_FORM); }}>Cancel</Button>
            <Button
              loading={saveMut.isPending}
              onClick={() =>
                saveMut.mutate({
                  id: editing?.id || null,
                  payload: {
                    code: form.code.trim().toUpperCase(),
                    name: form.name.trim(),
                    category: form.category,
                    defaultIntervalHrs: form.defaultIntervalHrs === '' ? null : Number(form.defaultIntervalHrs),
                    requiresOperator: form.requiresOperator,
                    defaultDailyRate: form.defaultDailyRate === '' ? null : Number(form.defaultDailyRate),
                    defaultDeposit: form.defaultDeposit === '' ? null : Number(form.defaultDeposit),
                    description: form.description.trim() || null,
                    isActive: form.isActive,
                  },
                })
              }
            >
              {editing ? 'Save Changes' : 'Create Category'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="ET-STRAW-REAPER" />
            <Input label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Straw Reaper" />
          </div>
          <Select label="Equipment Class" required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} options={CATEGORIES.map((c) => ({ value: c, label: humanizeEnum(c) }))} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Service Interval (hrs)" type="number" value={form.defaultIntervalHrs} onChange={(e) => setForm({ ...form, defaultIntervalHrs: e.target.value })} />
            <Input label="Default Daily Rate (₹)" type="number" step="0.01" value={form.defaultDailyRate} onChange={(e) => setForm({ ...form, defaultDailyRate: e.target.value })} />
            <Input label="Default Deposit (₹)" type="number" step="0.01" value={form.defaultDeposit} onChange={(e) => setForm({ ...form, defaultDeposit: e.target.value })} />
          </div>
          <Textarea label="Description" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <div className="flex flex-wrap gap-5 text-[13px] text-ink">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#287A50]" checked={form.requiresOperator} onChange={(e) => setForm({ ...form, requiresOperator: e.target.checked })} />
              Requires Operator
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#287A50]" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
              Active category
            </label>
          </div>
        </div>
      </Modal>
    </div>
  );
}
