import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, PackageCheck, Pencil, ArrowUpCircle, ArrowDownCircle } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateIST, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  Pagination,
  FilterBar,
  Input,
  Select,
  Textarea,
  StatCard,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

const PART_CATEGORIES = [
  { value: 'Belts', label: 'Belts' },
  { value: 'Filters', label: 'Filters' },
  { value: 'Lubricants', label: 'Lubricants' },
  { value: 'Hydraulics', label: 'Hydraulics' },
  { value: 'Electrical', label: 'Electrical' },
  { value: 'Tyres', label: 'Tyres & Tubes' },
  { value: 'Hardware', label: 'Hardware / Fasteners' },
  { value: 'Blades', label: 'Blades / Tynes' },
  { value: 'Other', label: 'Other' },
];

const PART_UNITS = [
  { value: 'PCS', label: 'Pieces (PCS)' },
  { value: 'LTR', label: 'Litres (LTR)' },
  { value: 'KG', label: 'Kilograms (KG)' },
  { value: 'SET', label: 'Sets (SET)' },
  { value: 'MTR', label: 'Metres (MTR)' },
  { value: 'BOX', label: 'Boxes (BOX)' },
];

function nowLocalInput() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
}

const INITIAL_FUEL_FORM = { equipmentId: '', jobId: '', operatorId: '', operatorName: '', litres: '20', unitPrice: '90', meterReadingAtFill: '', fuelStation: '', receiptReference: '', filledAt: nowLocalInput(), notes: '' };
const INITIAL_PART_FORM = { partCode: '', name: '', category: 'Belts', unit: 'PCS', currentStock: '0', minStock: '5', reorderQuantity: '5', unitCost: '0', storageLocation: '', supplierId: '' };
const INITIAL_MOVEMENT_FORM = { sparePartId: '', movementType: 'RECEIPT', quantity: '1', referenceNo: '', reason: '' };
const INITIAL_SUPPLIER_FORM = { supplierCode: '', name: '', contactPerson: '', phone: '', address: '' };
const INITIAL_PO_FORM = { supplierId: '', sparePartId: '', orderedQuantity: '5', unitCost: '1850', expectedDate: '' };

export function FuelLogsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_FUEL_FORM, filledAt: nowLocalInput() });

  const closeFuelModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_FUEL_FORM, filledAt: nowLocalInput() });
  };

  const q = useQuery({ queryKey: ['fuel-logs'], queryFn: () => unwrap(api.get('/fuel-logs')) });
  const eqQ = useQuery({ queryKey: ['equipment-heavy'], queryFn: () => unwrap(api.get('/equipment', { params: { category: 'HEAVY_MACHINE', limit: 50 } })) });
  const opQ = useQuery({ queryKey: ['adapter-operators'], queryFn: () => unwrap(api.get('/adapters/operators')) });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/fuel-logs', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fuel-logs'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Fuel filling recorded & synced to expenses');
      closeFuelModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const { items, summary } = q.data;
  const heavy = eqQ.data?.items || [];
  const operators = opQ.data?.items || [];
  const totalPreview = (Number(form.litres || 0) * Number(form.unitPrice || 0)).toFixed(2);

  return (
    <div>
      <PageHeader
        title="Fuel Management"
        subtitle="Diesel filling logs in Litres (L), automatically synced to Finance expenses."
        actions={
          <Button
            icon={Plus}
            onClick={() => {
              setForm((f) => ({ ...f, filledAt: nowLocalInput() }));
              setOpen(true);
            }}
          >
            Log Diesel Fill
          </Button>
        }
      />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard title="Total Diesel Filled" value={`${summary.totalLitresFilled} L`} subtitle={summary.note} />
        <StatCard title="Total Fuel Cost" value={formatINR(summary.totalFuelCost)} subtitle="Synced with Finance Expenses (ROHIT_FUEL)" />
      </div>
      <DataTable
        data={items}
        columns={[
          { key: 'fuelLogCode', label: 'Ref', render: (r) => <span className="font-semibold">{r.fuelLogCode}</span> },
          { key: 'equipment', label: 'Machine', render: (r) => `${r.equipment?.equipmentCode} — ${r.equipment?.name}` },
          { key: 'operatorName', label: 'Operator', render: (r) => r.operatorName || '—' },
          { key: 'litres', label: 'Quantity', render: (r) => `${r.litres} L` },
          { key: 'unitPrice', label: 'Rate / L', render: (r) => formatINR(r.unitPrice) },
          { key: 'totalCost', label: 'Total Cost', render: (r) => <span className="font-medium">{formatINR(r.totalCost)}</span> },
          { key: 'filledAt', label: 'Filled At (IST)', render: (r) => formatDateTimeIST(r.filledAt) },
          { key: 'expenseId', label: 'Expense Sync', render: (r) => (r.expenseId ? <StatusBadge status="ACTIVE" label="Synced" /> : <StatusBadge status="PENDING" label="Pending" />) },
        ]}
      />
      <Modal open={open} onClose={closeFuelModal} title="Record Diesel Filling">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate({
              ...form,
              jobId: form.jobId || null,
              operatorId: form.operatorId || null,
              operatorName: form.operatorName || null,
              fuelStation: form.fuelStation || null,
              litres: Number(form.litres),
              unitPrice: Number(form.unitPrice),
              filledAt: form.filledAt ? new Date(form.filledAt).toISOString() : undefined,
              meterReadingAtFill: form.meterReadingAtFill ? Number(form.meterReadingAtFill) : null,
              receiptReference: form.receiptReference || null,
            });
          }}
          className="space-y-4"
        >
          <Select label="Machine" required placeholder="Select machine..." value={form.equipmentId} onChange={(e) => setForm({ ...form, equipmentId: e.target.value })} options={heavy.map((e) => ({ value: e.id, label: `${e.equipmentCode} — ${e.name}` }))} />
          <Select
            label="Operator"
            placeholder="Select operator..."
            value={form.operatorId}
            onChange={(e) => {
              const op = operators.find((o) => o.id === e.target.value);
              setForm({ ...form, operatorId: e.target.value, operatorName: op?.name || '' });
            }}
            options={operators.map((o) => ({ value: o.id, label: `${o.name} (${o.code || o.phone})` }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Quantity (Litres - L)" type="number" step="0.01" required value={form.litres} onChange={(e) => setForm({ ...form, litres: e.target.value })} />
            <Input label="Price / Litre (₹)" type="number" step="0.01" required value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} />
            <Input label="Date & Time (auto)" type="datetime-local" value={form.filledAt} onChange={(e) => setForm({ ...form, filledAt: e.target.value })} />
            <Input label="Fuel Station" value={form.fuelStation} onChange={(e) => setForm({ ...form, fuelStation: e.target.value })} placeholder="e.g. HP Pump Indore" />
            <Input label="Job Reference" value={form.jobId} onChange={(e) => setForm({ ...form, jobId: e.target.value })} />
            <Input label="Receipt Reference" value={form.receiptReference} onChange={(e) => setForm({ ...form, receiptReference: e.target.value })} />
          </div>
          <div className="rounded-btn border border-border bg-app-bg px-3 py-2 text-[13px]">
            Calculated Total Cost: <strong className="text-ink">{formatINR(totalPreview)}</strong>
          </div>
          <Input label="Engine Meter at Fill (hrs)" type="number" step="0.01" value={form.meterReadingAtFill} onChange={(e) => setForm({ ...form, meterReadingAtFill: e.target.value })} />
          <Textarea label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeFuelModal} disabled={mut.isPending}>Cancel</Button>
            <Button type="submit" loading={mut.isPending}>Save Fuel Log</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SparePartsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [adjustTarget, setAdjustTarget] = useState(null);
  const [adjustForm, setAdjustForm] = useState({ movementType: 'RECEIPT', quantity: '1', referenceNo: '', reason: '' });
  const [form, setForm] = useState({ ...INITIAL_PART_FORM });

  const closePartModal = () => {
    setOpen(false);
    setEditTarget(null);
    setForm({ ...INITIAL_PART_FORM });
  };

  const q = useQuery({ queryKey: ['spare-parts'], queryFn: () => unwrap(api.get('/spare-parts')) });
  const supQ = useQuery({ queryKey: ['suppliers'], queryFn: () => unwrap(api.get('/suppliers')) });

  const createMut = useMutation({
    mutationFn: (p) => unwrap(api.post('/spare-parts', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Spare part added');
      closePartModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const editMut = useMutation({
    mutationFn: ({ id, p }) => unwrap(api.patch(`/spare-parts/${id}`, p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      toast.success('Spare part details updated');
      setEditTarget(null);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const adjustMut = useMutation({
    mutationFn: (p) => unwrap(api.post('/stock-movements', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Stock updated & logged in Stock Movements');
      setAdjustTarget(null);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const items = q.data?.items || [];
  const suppliers = supQ.data || [];

  return (
    <div>
      <PageHeader
        title="Spare Parts Inventory"
        subtitle="Edit part details or add/issue stock safely (every change creates an auditable Stock Movement)."
        actions={
          <Button
            icon={Plus}
            onClick={() => {
              setEditTarget(null);
              setForm({ partCode: '', name: '', category: 'Belts', unit: 'PCS', currentStock: '0', minStock: '5', reorderQuantity: '5', unitCost: '0', storageLocation: '', supplierId: '' });
              setOpen(true);
            }}
          >
            Add Spare Part
          </Button>
        }
      />
      <DataTable
        loading={q.isLoading}
        data={items}
        columns={[
          { key: 'partCode', label: 'Code', render: (r) => <span className="font-semibold">{r.partCode}</span> },
          { key: 'name', label: 'Part Name' },
          { key: 'category', label: 'Category', render: (r) => r.category || '—' },
          { key: 'stock', label: 'Current / Min', render: (r) => <span className="font-medium">{r.currentStock} / {r.minStock} {r.unit}</span> },
          { key: 'unitCost', label: 'Unit Cost', render: (r) => formatINR(r.unitCost) },
          { key: 'storageLocation', label: 'Location', render: (r) => r.storageLocation || '—' },
          { key: 'stockStatus', label: 'Status', render: (r) => <StatusBadge status={r.stockStatus === 'OUT_OF_STOCK' ? 'OVERDUE' : r.stockStatus === 'LOW_STOCK' ? 'PENDING' : 'ACTIVE'} label={humanizeEnum(r.stockStatus)} /> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex justify-end gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={ArrowUpCircle}
                  onClick={() => {
                    setAdjustTarget(r);
                    setAdjustForm({ movementType: 'RECEIPT', quantity: '1', referenceNo: '', reason: '' });
                  }}
                >
                  + Stock
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  icon={ArrowDownCircle}
                  onClick={() => {
                    setAdjustTarget(r);
                    setAdjustForm({ movementType: 'ISSUE', quantity: '1', referenceNo: '', reason: '' });
                  }}
                >
                  - Issue
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Pencil}
                  onClick={() => {
                    setEditTarget(r);
                    setForm({
                      partCode: r.partCode,
                      name: r.name,
                      category: r.category || 'Other',
                      unit: r.unit || 'PCS',
                      currentStock: String(r.currentStock),
                      minStock: String(r.minStock),
                      reorderQuantity: String(r.reorderQuantity || 0),
                      unitCost: String(r.unitCost),
                      storageLocation: r.storageLocation || '',
                      supplierId: r.supplierId || '',
                    });
                    setOpen(true);
                  }}
                >
                  Edit
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal open={open} onClose={closePartModal} title={editTarget ? `Edit Spare Part — ${editTarget.partCode}` : 'Add Spare Part'}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const base = {
              partCode: form.partCode,
              name: form.name,
              category: form.category || null,
              unit: form.unit || 'PCS',
              minStock: Number(form.minStock),
              reorderQuantity: Number(form.reorderQuantity || 0),
              unitCost: Number(form.unitCost),
              storageLocation: form.storageLocation || null,
              supplierId: form.supplierId || null,
            };
            if (editTarget) editMut.mutate({ id: editTarget.id, p: base });
            else createMut.mutate({ ...base, currentStock: Number(form.currentStock) });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <Input label="Part Code" required disabled={Boolean(editTarget)} value={form.partCode} onChange={(e) => setForm({ ...form, partCode: e.target.value })} />
            <Input label="Part Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} options={PART_CATEGORIES} />
            <Select label="Unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} options={PART_UNITS} />
            {!editTarget && (
              <Input label="Opening Stock" type="number" step="0.01" value={form.currentStock} onChange={(e) => setForm({ ...form, currentStock: e.target.value })} />
            )}
            <Input label="Min Stock Alert" type="number" step="0.01" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} />
            <Input label="Reorder Quantity" type="number" step="0.01" value={form.reorderQuantity} onChange={(e) => setForm({ ...form, reorderQuantity: e.target.value })} />
            <Input label="Unit Cost (₹)" type="number" step="0.01" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} />
            <Input label="Storage Location" value={form.storageLocation} onChange={(e) => setForm({ ...form, storageLocation: e.target.value })} placeholder="Rack A-1" />
            <Select label="Supplier" placeholder="Optional..." value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
          </div>
          {editTarget && (
            <p className="text-[11px] text-muted">To increase or decrease stock quantity, use the <strong>+ Stock</strong> or <strong>- Issue</strong> button so a Stock Movement audit row is created.</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closePartModal}>Cancel</Button>
            <Button type="submit" loading={createMut.isPending || editMut.isPending}>Save Part</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(adjustTarget)} onClose={() => setAdjustTarget(null)} title={`Adjust Stock — ${adjustTarget?.name || ''} (${adjustTarget?.currentStock} ${adjustTarget?.unit || ''})`} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            adjustMut.mutate({
              sparePartId: adjustTarget.id,
              movementType: adjustForm.movementType,
              quantity: Number(adjustForm.quantity),
              referenceNo: adjustForm.referenceNo || null,
              reason: adjustForm.reason || 'Manual stock update',
            });
          }}
          className="space-y-4"
        >
          <Select
            label="Movement Type"
            value={adjustForm.movementType}
            onChange={(e) => setAdjustForm({ ...adjustForm, movementType: e.target.value })}
            options={[
              { value: 'RECEIPT', label: 'Add Stock — Receipt (+)' },
              { value: 'RETURN', label: 'Add Stock — Return (+)' },
              { value: 'ADJUSTMENT_IN', label: 'Add Stock — Adjustment (+)' },
              { value: 'ISSUE', label: 'Remove Stock — Issue (-)' },
              { value: 'MAINTENANCE_CONSUMPTION', label: 'Remove Stock — Maintenance (-)' },
              { value: 'DAMAGED_STOCK', label: 'Remove Stock — Damaged (-)' },
              { value: 'WRITE_OFF', label: 'Remove Stock — Write Off (-)' },
            ]}
          />
          <Input label={`Quantity (${adjustTarget?.unit || 'PCS'})`} type="number" step="0.01" min="0.01" required value={adjustForm.quantity} onChange={(e) => setAdjustForm({ ...adjustForm, quantity: e.target.value })} />
          <Input label="Reference / Bill No." value={adjustForm.referenceNo} onChange={(e) => setAdjustForm({ ...adjustForm, referenceNo: e.target.value })} />
          <Input label="Reason" required value={adjustForm.reason} onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })} placeholder="e.g. Received from supplier" />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAdjustTarget(null)}>Cancel</Button>
            <Button type="submit" loading={adjustMut.isPending}>Update Stock</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function StockMovementsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [partFilter, setPartFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_MOVEMENT_FORM });

  const closeMovementModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_MOVEMENT_FORM });
  };

  const q = useQuery({
    queryKey: ['stock-movements', page, partFilter, typeFilter],
    queryFn: () =>
      unwrap(
        api.get('/stock-movements', {
          params: { page, limit: 15, sparePartId: partFilter || undefined, movementType: typeFilter || undefined },
        })
      ),
  });
  const partsQ = useQuery({ queryKey: ['spare-parts'], queryFn: () => unwrap(api.get('/spare-parts')) });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/stock-movements', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Stock movement recorded');
      closeMovementModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const items = q.data?.items || [];
  const meta = q.data?.meta;
  const parts = partsQ.data?.items || [];
  const isIn = (t) => ['RECEIPT', 'RETURN', 'ADJUSTMENT_IN'].includes(t);

  return (
    <div>
      <PageHeader
        title="Stock Movements"
        subtitle="Full ledger showing Previous Stock → Change (+/−) → New Balance for every spare part."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Record Movement</Button>}
      />
      <FilterBar>
        <Select
          value={partFilter}
          onChange={(e) => { setPartFilter(e.target.value); setPage(1); }}
          className="w-60"
          placeholder="All Spare Parts"
          options={parts.map((p) => ({ value: p.id, label: `${p.partCode} — ${p.name}` }))}
        />
        <Select
          value={typeFilter}
          onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
          className="w-56"
          placeholder="All Movement Types"
          options={[
            { value: 'RECEIPT', label: 'Receipt (+)' },
            { value: 'RETURN', label: 'Return (+)' },
            { value: 'ADJUSTMENT_IN', label: 'Adjustment In (+)' },
            { value: 'ISSUE', label: 'Issue (-)' },
            { value: 'REPAIR_CONSUMPTION', label: 'Repair Consumption (-)' },
            { value: 'MAINTENANCE_CONSUMPTION', label: 'Maintenance Consumption (-)' },
            { value: 'DAMAGED_STOCK', label: 'Damaged Stock (-)' },
            { value: 'WRITE_OFF', label: 'Write Off (-)' },
          ]}
        />
      </FilterBar>
      <DataTable
        loading={q.isLoading}
        data={items}
        emptyTitle="No stock movements match these filters"
        columns={[
          { key: 'movementCode', label: 'Ref', render: (r) => <span className="font-semibold">{r.movementCode}</span> },
          { key: 'part', label: 'Spare Part', render: (r) => `${r.sparePart?.partCode} — ${r.sparePart?.name}` },
          { key: 'movementType', label: 'Type', render: (r) => <StatusBadge status={isIn(r.movementType) ? 'ACTIVE' : 'PENDING'} label={humanizeEnum(r.movementType)} /> },
          { key: 'previousStock', label: 'Prev', render: (r) => `${r.previousStock} ${r.sparePart?.unit || ''}` },
          {
            key: 'quantity',
            label: 'Change',
            render: (r) => (
              <span className={`font-semibold ${isIn(r.movementType) ? 'text-success' : 'text-danger'}`}>
                {isIn(r.movementType) ? '+' : '-'}{r.quantity} {r.sparePart?.unit || ''}
              </span>
            ),
          },
          { key: 'balanceAfter', label: 'New Balance', render: (r) => <span className="font-semibold">{r.balanceAfter} {r.sparePart?.unit || ''}</span> },
          { key: 'reason', label: 'Reason', render: (r) => r.reason || r.referenceNo || '—' },
          { key: 'performedAt', label: 'Date & Time (IST)', render: (r) => formatDateTimeIST(r.performedAt) },
        ]}
      />
      {meta && <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} limit={meta.limit} onPageChange={setPage} />}

      <Modal open={open} onClose={closeMovementModal} title="Record Stock Movement" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate({ ...form, quantity: Number(form.quantity), referenceNo: form.referenceNo || null, reason: form.reason || null });
          }}
          className="space-y-4"
        >
          <Select label="Spare Part" required placeholder="Select part..." value={form.sparePartId} onChange={(e) => setForm({ ...form, sparePartId: e.target.value })} options={parts.map((p) => ({ value: p.id, label: `${p.partCode} — ${p.name} (${p.currentStock} ${p.unit})` }))} />
          <Select
            label="Movement Type"
            value={form.movementType}
            onChange={(e) => setForm({ ...form, movementType: e.target.value })}
            options={[
              { value: 'RECEIPT', label: 'Stock Receipt (+)' },
              { value: 'RETURN', label: 'Stock Return (+)' },
              { value: 'ADJUSTMENT_IN', label: 'Adjustment In (+)' },
              { value: 'ISSUE', label: 'Stock Issue (-)' },
              { value: 'MAINTENANCE_CONSUMPTION', label: 'Maintenance Consumption (-)' },
              { value: 'DAMAGED_STOCK', label: 'Damaged Stock (-)' },
              { value: 'WRITE_OFF', label: 'Write Off (-)' },
            ]}
          />
          <Input label="Quantity" type="number" step="0.01" min="0.01" required value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          <Input label="Reference No." value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} />
          <Input label="Reason" required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeMovementModal} disabled={mut.isPending}>Cancel</Button>
            <Button type="submit" loading={mut.isPending}>Submit</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SuppliersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [form, setForm] = useState({ ...INITIAL_SUPPLIER_FORM });

  const closeSupplierModal = () => {
    setOpen(false);
    setEditTarget(null);
    setForm({ ...INITIAL_SUPPLIER_FORM });
  };

  const q = useQuery({ queryKey: ['suppliers'], queryFn: () => unwrap(api.get('/suppliers')) });
  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/suppliers', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      toast.success('Supplier created');
      closeSupplierModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });
  const editMut = useMutation({
    mutationFn: ({ id, p }) => unwrap(api.patch(`/suppliers/${id}`, p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      toast.success('Supplier updated');
      setEditTarget(null);
      setOpen(false);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Spare parts and lubricant vendors for Dharti Agri Rentals."
        actions={
          <Button
            icon={Plus}
            onClick={() => {
              setEditTarget(null);
              setForm({ supplierCode: '', name: '', contactPerson: '', phone: '', address: '' });
              setOpen(true);
            }}
          >
            Add Supplier
          </Button>
        }
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'supplierCode', label: 'Code', render: (r) => <span className="font-semibold">{r.supplierCode}</span> },
          { key: 'name', label: 'Supplier' },
          { key: 'contactPerson', label: 'Contact', render: (r) => r.contactPerson || '—' },
          { key: 'phone', label: 'Phone', render: (r) => r.phone || '—' },
          { key: 'address', label: 'Address', render: (r) => r.address || '—' },
          { key: 'parts', label: 'Linked Parts', render: (r) => r._count?.spareParts ?? 0 },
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
                  setEditTarget(r);
                  setForm({
                    supplierCode: r.supplierCode,
                    name: r.name,
                    contactPerson: r.contactPerson || '',
                    phone: r.phone || '',
                    address: r.address || '',
                  });
                  setOpen(true);
                }}
              >
                Edit
              </Button>
            ),
          },
        ]}
      />
      <Modal open={open} onClose={closeSupplierModal} title={editTarget ? `Edit Supplier — ${editTarget.supplierCode}` : 'Add Supplier'} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (editTarget) editMut.mutate({ id: editTarget.id, p: form });
            else mut.mutate(form);
          }}
          className="space-y-4"
        >
          <Input label="Supplier Code" required disabled={Boolean(editTarget)} value={form.supplierCode} onChange={(e) => setForm({ ...form, supplierCode: e.target.value })} />
          <Input label="Company Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Contact Person" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
          <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeSupplierModal}>Cancel</Button>
            <Button type="submit" loading={mut.isPending || editMut.isPending}>Save Supplier</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function PurchaseOrdersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_PO_FORM });

  const closePoModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_PO_FORM });
  };

  const q = useQuery({ queryKey: ['purchase-orders'], queryFn: () => unwrap(api.get('/purchase-orders')) });
  const supQ = useQuery({ queryKey: ['suppliers'], queryFn: () => unwrap(api.get('/suppliers')) });
  const partsQ = useQuery({ queryKey: ['spare-parts'], queryFn: () => unwrap(api.get('/spare-parts')) });

  const createMut = useMutation({
    mutationFn: (p) => unwrap(api.post('/purchase-orders', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      toast.success('Purchase order created');
      closePoModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const receiveMut = useMutation({
    mutationFn: (po) =>
      unwrap(
        api.post(`/purchase-orders/${po.id}/receive`, {
          idempotencyKey: `ui-recv-${po.id}-${po.items.map((i) => i.receivedQuantity).join('-')}`,
          items: po.items
            .filter((i) => Number(i.orderedQuantity) > Number(i.receivedQuantity))
            .map((i) => ({
              purchaseOrderItemId: i.id,
              receivedQuantity: Number(i.orderedQuantity) - Number(i.receivedQuantity),
            })),
        })
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Goods received & stock updated');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const suppliers = supQ.data || [];
  const parts = partsQ.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Purchase Orders"
        subtitle="Track spare parts orders and prevent duplicate stock receipts."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>New Purchase Order</Button>}
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'poCode', label: 'PO Code', render: (r) => <span className="font-semibold">{r.poCode}</span> },
          { key: 'supplier', label: 'Supplier', render: (r) => r.supplier?.name },
          { key: 'items', label: 'Items', render: (r) => r.items?.map((i) => `${i.sparePart?.name} (${i.receivedQuantity}/${i.orderedQuantity})`).join(', ') },
          { key: 'totalAmount', label: 'Total', render: (r) => formatINR(r.totalAmount) },
          { key: 'expectedDate', label: 'Expected', render: (r) => formatDateIST(r.expectedDate) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'actions',
            label: '',
            align: 'right',
            render: (r) =>
              ['ORDERED', 'PARTIALLY_RECEIVED'].includes(r.status) ? (
                <Button variant="secondary" size="sm" icon={PackageCheck} onClick={() => receiveMut.mutate(r)} loading={receiveMut.isPending && receiveMut.variables?.id === r.id}>
                  Receive All
                </Button>
              ) : null,
          },
        ]}
      />
      <Modal open={open} onClose={closePoModal} title="Create Purchase Order" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMut.mutate({
              supplierId: form.supplierId,
              expectedDate: form.expectedDate || null,
              status: 'ORDERED',
              items: [{ sparePartId: form.sparePartId, orderedQuantity: Number(form.orderedQuantity), unitCost: Number(form.unitCost) }],
            });
          }}
          className="space-y-4"
        >
          <Select label="Supplier" required placeholder="Select supplier..." value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
          <Select
            label="Spare Part"
            required
            placeholder="Select part..."
            value={form.sparePartId}
            onChange={(e) => {
              const pt = parts.find((x) => x.id === e.target.value);
              setForm({ ...form, sparePartId: e.target.value, unitCost: pt ? String(pt.unitCost) : form.unitCost });
            }}
            options={parts.map((p) => ({ value: p.id, label: `${p.partCode} — ${p.name} (${p.unit})` }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Order Qty" type="number" step="0.01" min="1" required value={form.orderedQuantity} onChange={(e) => setForm({ ...form, orderedQuantity: e.target.value })} />
            <Input label="Unit Cost (₹)" type="number" step="0.01" min="0" required value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} />
          </div>
          <Input label="Expected Delivery Date" type="date" value={form.expectedDate} onChange={(e) => setForm({ ...form, expectedDate: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closePoModal} disabled={createMut.isPending}>Cancel</Button>
            <Button type="submit" loading={createMut.isPending}>Create PO</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
