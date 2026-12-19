import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, PackageCheck } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateIST, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  Pagination,
  Input,
  Select,
  Textarea,
  StatCard,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

const INITIAL_FUEL_FORM = { equipmentId: '', jobId: '', operatorName: '', litres: '20', unitPrice: '90', meterReadingAtFill: '', receiptReference: '', notes: '' };
const INITIAL_PART_FORM = { partCode: '', name: '', category: '', unit: 'PCS', currentStock: '0', minStock: '5', unitCost: '0', storageLocation: '' };
const INITIAL_MOVEMENT_FORM = { sparePartId: '', movementType: 'RECEIPT', quantity: '1', referenceNo: '', reason: '' };
const INITIAL_SUPPLIER_FORM = { supplierCode: '', name: '', contactPerson: '', phone: '', address: '' };
const INITIAL_PO_FORM = { supplierId: '', sparePartId: '', orderedQuantity: '5', unitCost: '1850', expectedDate: '' };

export function FuelLogsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_FUEL_FORM });

  const closeFuelModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_FUEL_FORM });
  };

  const q = useQuery({ queryKey: ['fuel-logs'], queryFn: () => unwrap(api.get('/fuel-logs')) });
  const eqQ = useQuery({ queryKey: ['equipment-heavy'], queryFn: () => unwrap(api.get('/equipment', { params: { category: 'HEAVY_MACHINE', limit: 50 } })) });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/fuel-logs', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fuel-logs'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Fuel filling recorded');
      closeFuelModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const { items, summary } = q.data;
  const heavy = eqQ.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Fuel Management"
        subtitle="Diesel filling logs tied to machine and job. Note: fuel filled is distinct from actual consumption."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Log Diesel Fill</Button>}
      />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard title="Total Diesel Filled" value={`${summary.totalLitresFilled} L`} subtitle={summary.note} />
        <StatCard title="Total Fuel Cost" value={formatINR(summary.totalFuelCost)} subtitle="Exposed to Daksh's finance service" />
      </div>
      <DataTable
        data={items}
        columns={[
          { key: 'fuelLogCode', label: 'Ref', render: (r) => <span className="font-semibold">{r.fuelLogCode}</span> },
          { key: 'equipment', label: 'Machine', render: (r) => `${r.equipment?.equipmentCode} — ${r.equipment?.name}` },
          { key: 'jobId', label: 'Job Ref', render: (r) => r.jobId || '—' },
          { key: 'litres', label: 'Litres', render: (r) => `${r.litres} L` },
          { key: 'unitPrice', label: 'Rate/L', render: (r) => formatINR(r.unitPrice) },
          { key: 'totalCost', label: 'Total Cost', render: (r) => <span className="font-medium">{formatINR(r.totalCost)}</span> },
          { key: 'filledAt', label: 'Filled At', render: (r) => formatDateTimeIST(r.filledAt) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
      />
      <Modal open={open} onClose={closeFuelModal} title="Record Diesel Filling">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate({
              ...form,
              jobId: form.jobId || null,
              operatorName: form.operatorName || null,
              litres: Number(form.litres),
              unitPrice: Number(form.unitPrice),
              meterReadingAtFill: form.meterReadingAtFill ? Number(form.meterReadingAtFill) : null,
              receiptReference: form.receiptReference || null,
            });
          }}
          className="space-y-4"
        >
          <Select label="Machine" required placeholder="Select machine..." value={form.equipmentId} onChange={(e) => setForm({ ...form, equipmentId: e.target.value })} options={heavy.map((e) => ({ value: e.id, label: `${e.equipmentCode} — ${e.name}` }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Litres Filled" type="number" step="0.01" required value={form.litres} onChange={(e) => setForm({ ...form, litres: e.target.value })} />
            <Input label="Price / Litre (₹)" type="number" step="0.01" required value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} />
            <Input label="Job Reference" value={form.jobId} onChange={(e) => setForm({ ...form, jobId: e.target.value })} />
            <Input label="Receipt Reference" value={form.receiptReference} onChange={(e) => setForm({ ...form, receiptReference: e.target.value })} />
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
  const [form, setForm] = useState({ ...INITIAL_PART_FORM });

  const closePartModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_PART_FORM });
  };

  const q = useQuery({ queryKey: ['spare-parts'], queryFn: () => unwrap(api.get('/spare-parts')) });
  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/spare-parts', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Spare part added');
      closePartModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const items = q.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Spare Parts Inventory"
        subtitle="Low-stock alerts and transactional stock balance (never allows negative inventory)."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Add Spare Part</Button>}
      />
      <DataTable
        loading={q.isLoading}
        data={items}
        columns={[
          { key: 'partCode', label: 'Code', render: (r) => <span className="font-semibold">{r.partCode}</span> },
          { key: 'name', label: 'Part Name' },
          { key: 'category', label: 'Category', render: (r) => r.category || '—' },
          { key: 'stock', label: 'Current / Min', render: (r) => `${r.currentStock} / ${r.minStock} ${r.unit}` },
          { key: 'unitCost', label: 'Unit Cost', render: (r) => formatINR(r.unitCost) },
          { key: 'storageLocation', label: 'Location', render: (r) => r.storageLocation || '—' },
          { key: 'stockStatus', label: 'Status', render: (r) => <StatusBadge status={r.stockStatus === 'OUT_OF_STOCK' ? 'OVERDUE' : r.stockStatus === 'LOW_STOCK' ? 'PENDING' : 'ACTIVE'} label={humanizeEnum(r.stockStatus)} /> },
        ]}
      />
      <Modal open={open} onClose={closePartModal} title="Add Spare Part">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate({
              ...form,
              currentStock: Number(form.currentStock),
              minStock: Number(form.minStock),
              unitCost: Number(form.unitCost),
            });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <Input label="Part Code" required value={form.partCode} onChange={(e) => setForm({ ...form, partCode: e.target.value })} />
            <Input label="Part Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            <Input label="Unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            <Input label="Opening Stock" type="number" step="0.01" value={form.currentStock} onChange={(e) => setForm({ ...form, currentStock: e.target.value })} />
            <Input label="Min Stock Alert" type="number" step="0.01" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} />
            <Input label="Unit Cost (₹)" type="number" step="0.01" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} />
            <Input label="Storage Location" value={form.storageLocation} onChange={(e) => setForm({ ...form, storageLocation: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closePartModal} disabled={mut.isPending}>Cancel</Button>
            <Button type="submit" loading={mut.isPending}>Save Part</Button>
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
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_MOVEMENT_FORM });

  const closeMovementModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_MOVEMENT_FORM });
  };

  const q = useQuery({ queryKey: ['stock-movements', page], queryFn: () => unwrap(api.get('/stock-movements', { params: { page, limit: 15 } })) });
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

  return (
    <div>
      <PageHeader
        title="Stock Movements"
        subtitle="Audit trail of receipts, issues, repair consumptions, returns, and adjustments."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Record Movement</Button>}
      />
      <DataTable
        loading={q.isLoading}
        data={items}
        columns={[
          { key: 'movementCode', label: 'Ref', render: (r) => <span className="font-semibold">{r.movementCode}</span> },
          { key: 'part', label: 'Spare Part', render: (r) => `${r.sparePart?.partCode} — ${r.sparePart?.name}` },
          { key: 'movementType', label: 'Type', render: (r) => humanizeEnum(r.movementType) },
          { key: 'quantity', label: 'Qty', render: (r) => `${r.quantity} ${r.sparePart?.unit || ''}` },
          { key: 'balanceAfter', label: 'Balance After' },
          { key: 'totalCost', label: 'Value', render: (r) => formatINR(r.totalCost) },
          { key: 'performedAt', label: 'Date', render: (r) => formatDateTimeIST(r.performedAt) },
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
              { value: 'ADJUSTMENT_OUT', label: 'Adjustment Out (-)' },
            ]}
          />
          <Input label="Quantity" type="number" step="0.01" min="0.01" required value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          <Input label="Reference No." value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} />
          <Input label="Reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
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
  const [form, setForm] = useState({ ...INITIAL_SUPPLIER_FORM });

  const closeSupplierModal = () => {
    setOpen(false);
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

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Spare parts and lubricant vendors for Dharti Agri Rentals."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Add Supplier</Button>}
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
        ]}
      />
      <Modal open={open} onClose={closeSupplierModal} title="Add Supplier" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate(form);
          }}
          className="space-y-4"
        >
          <Input label="Supplier Code" required value={form.supplierCode} onChange={(e) => setForm({ ...form, supplierCode: e.target.value })} />
          <Input label="Company Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Contact Person" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
          <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeSupplierModal} disabled={mut.isPending}>Cancel</Button>
            <Button type="submit" loading={mut.isPending}>Save Supplier</Button>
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
          <Select label="Spare Part" required placeholder="Select part..." value={form.sparePartId} onChange={(e) => setForm({ ...form, sparePartId: e.target.value })} options={parts.map((p) => ({ value: p.id, label: `${p.partCode} — ${p.name}` }))} />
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
