import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Ruler, Calculator } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  FilterBar,
  Input,
  Select,
  DataTable,
  StatusBadge,
  Modal,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST } from '../../utils/format.js';

const UNITS = ['BIGHA', 'ACRE', 'HECTARE', 'SQUARE_METER'];
const EMPTY_FORM = {
  district: 'Indore',
  unit: 'BIGHA',
  toAcreFactor: '0.625',
  label: '',
  notes: '',
  isActive: true,
};

export default function AreaConversionsPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['admin:settings:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [districtFilter, setDistrictFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const [calc, setCalc] = useState({ district: 'Indore', unit: 'BIGHA', value: '5' });
  const [calcResult, setCalcResult] = useState(null);

  const query = useQuery({
    queryKey: ['master-area-conversions', districtFilter],
    queryFn: () =>
      unwrap(
        api.get('/admin/master-data/area-conversions', {
          params: { district: districtFilter || undefined },
        })
      ),
  });

  const saveMut = useMutation({
    mutationFn: ({ id, payload }) =>
      id
        ? unwrap(api.patch(`/admin/master-data/area-conversions/${id}`, payload))
        : unwrap(api.post('/admin/master-data/area-conversions', payload)),
    onSuccess: () => {
      toast.success(editing ? 'Conversion rule updated' : 'Conversion rule added');
      setModalOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      qc.invalidateQueries({ queryKey: ['master-area-conversions'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const calcMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/admin/master-data/area-conversions/convert', payload)),
    onSuccess: (res) => setCalcResult(res),
    onError: (err) => {
      setCalcResult(null);
      toast.error(extractErrorMessage(err));
    },
  });

  const openEdit = (row) => {
    setEditing(row);
    setForm({
      district: row.district,
      unit: row.unit,
      toAcreFactor: String(row.toAcreFactor),
      label: row.label || '',
      notes: row.notes || '',
      isActive: Boolean(row.isActive),
    });
    setModalOpen(true);
  };

  return (
    <div>
      <PageHeader
        title="Area Conversion Settings"
        subtitle="District-specific bigha-to-acre conversion rules — original entered units are preserved alongside canonical acres"
        actions={
          canWrite && (
            <Button icon={Plus} onClick={() => { setEditing(null); setForm(EMPTY_FORM); setModalOpen(true); }}>
              Add Rule
            </Button>
          )
        }
      />

      {/* Interactive Live Converter */}
      <div className="mb-5 rounded-card border border-border bg-card p-5">
        <div className="mb-3 flex items-center gap-2">
          <Calculator className="h-4 w-4 text-primary" />
          <h2 className="text-[15px] font-semibold text-ink">Live Bigha / Local Unit → Acre Converter</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Input label="District" value={calc.district} onChange={(e) => setCalc({ ...calc, district: e.target.value })} />
          <Select label="Entered Unit" value={calc.unit} onChange={(e) => setCalc({ ...calc, unit: e.target.value })} options={UNITS.map((u) => ({ value: u, label: u }))} />
          <Input label="Entered Area" type="number" step="0.01" value={calc.value} onChange={(e) => setCalc({ ...calc, value: e.target.value })} />
          <div className="flex items-end">
            <Button
              loading={calcMut.isPending}
              onClick={() => {
                if (!Number(calc.value) || Number(calc.value) <= 0) {
                  toast.error('Enter an area value greater than 0');
                  return;
                }
                calcMut.mutate({ district: calc.district.trim(), unit: calc.unit, value: Number(calc.value) });
              }}
            >
              Convert to Acres
            </Button>
          </div>
        </div>
        {calcResult && (
          <div className="mt-4 rounded-btn border border-success/25 bg-[#f0fdf4] px-4 py-3 text-[13px] text-ink">
            <strong>{calcResult.originalValue} {calcResult.originalUnit}</strong> in {calcResult.district} × factor{' '}
            <strong>{calcResult.conversionFactor}</strong> ={' '}
            <strong className="text-primary">{calcResult.canonicalAcres} acres</strong>
            {calcResult.ruleLabel ? ` (${calcResult.ruleLabel})` : ''}
          </div>
        )}
      </div>

      <FilterBar>
        <div className="w-56">
          <Input placeholder="Filter by district (e.g. Indore)" value={districtFilter} onChange={(e) => setDistrictFilter(e.target.value)} />
        </div>
      </FilterBar>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyIcon={Ruler}
          emptyTitle="No area conversion rules found"
          columns={[
            { key: 'district', label: 'District' },
            { key: 'unit', label: 'Source Unit' },
            { key: 'toAcreFactor', label: 'Factor → Acres', align: 'right' },
            { key: 'label', label: 'Rule Label', render: (r) => r.label || '—' },
            { key: 'effectiveFrom', label: 'Effective From', render: (r) => formatDateIST(r.effectiveFrom) },
            { key: 'effectiveTo', label: 'Effective To', render: (r) => formatDateIST(r.effectiveTo) },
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
        title={editing ? `Edit Rule — ${editing.district} (${editing.unit})` : 'Add Area Conversion Rule'}
        description="Reuses live unit_conversions table; historical field records retain their original factor."
        footer={
          <>
            <Button variant="outline" onClick={() => { setModalOpen(false); setEditing(null); setForm(EMPTY_FORM); }}>
              Cancel
            </Button>
            <Button
              loading={saveMut.isPending}
              onClick={() => {
                if (!Number(form.toAcreFactor) || Number(form.toAcreFactor) <= 0) {
                  toast.error('Conversion factor must be greater than 0');
                  return;
                }
                const payload = editing
                  ? { toAcreFactor: Number(form.toAcreFactor), label: form.label.trim() || null, notes: form.notes.trim() || null, isActive: form.isActive }
                  : { district: form.district.trim(), unit: form.unit, toAcreFactor: Number(form.toAcreFactor), label: form.label.trim() || null, notes: form.notes.trim() || null, isActive: form.isActive };
                saveMut.mutate({ id: editing?.id || null, payload });
              }}
            >
              {editing ? 'Save Changes' : 'Create Rule'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="District" required disabled={Boolean(editing)} value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} />
            <Select label="Unit" required disabled={Boolean(editing)} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} options={UNITS.map((u) => ({ value: u, label: u }))} />
          </div>
          <Input label="Conversion Factor to Acres" type="number" step="0.000001" required helperText="Example: 1 Indore Bigha = 0.625 Acres" value={form.toAcreFactor} onChange={(e) => setForm({ ...form, toAcreFactor: e.target.value })} />
          <Input label="Label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Indore Local Bigha" />
          <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" className="accent-[#287A50]" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Active rule
          </label>
        </div>
      </Modal>
    </div>
  );
}
