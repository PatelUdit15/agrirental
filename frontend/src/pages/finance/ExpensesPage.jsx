import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Receipt, Landmark, Ban } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  Button,
  FilterBar,
  SearchInput,
  Select,
  DataTable,
  Pagination,
  StatusBadge,
  Modal,
  Input,
  Textarea,
  ConfirmDialog,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, todayIstIso } from '../../utils/format.js';

const CATEGORIES = [
  'DIESEL',
  'MAINTENANCE',
  'REPAIRS',
  'SPARE_PARTS',
  'OPERATOR_WAGES',
  'TRANSPORTATION',
  'LOAN_INTEREST',
  'OTHER_OPERATIONAL',
  'EQUIPMENT_PURCHASE',
];

export default function ExpensesPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [expenseClass, setExpenseClass] = useState('');
  const [open, setOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState('');

  const [form, setForm] = useState({
    category: 'DIESEL',
    expenseClass: 'OPERATING',
    amount: '',
    quantity: '',
    unitLabel: 'L',
    unitCost: '',
    equipmentCodeSnapshot: '',
    equipmentNameSnapshot: '',
    vendorName: '',
    billNumber: '',
    expenseDate: todayIstIso(),
    sourceModule: 'MANUAL',
    sourceRecordId: '',
    description: '',
  });

  const query = useQuery({
    queryKey: ['expenses', page, search, category, expenseClass],
    queryFn: () =>
      unwrap(
        api.get('/finance/expenses', {
          params: {
            page,
            limit: 20,
            search: search || undefined,
            category: category || undefined,
            expenseClass: expenseClass || undefined,
          },
        })
      ),
  });

  const upstreamQuery = useQuery({
    queryKey: ['unposted-upstream-expenses'],
    queryFn: () => unwrap(api.get('/integrations/unposted-expenses')),
  });

  const syncFuelMut = useMutation({
    mutationFn: (fuelLogId) => unwrap(api.post(`/finance/expenses/sync-fuel/${encodeURIComponent(fuelLogId)}`)),
    onSuccess: (exp) => {
      toast.success(`Fuel log synced as ${exp.expenseNumber}`);
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['unposted-upstream-expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const unpostedFuel = (upstreamQuery.data?.fuel || []).filter((f) => !f.postedExpenseNumber);

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/expenses', payload)),
    onSuccess: () => {
      toast.success('Expense recorded');
      setOpen(false);
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const voidMut = useMutation({
    mutationFn: ({ id, reason }) => unwrap(api.post(`/finance/expenses/${id}/void`, { reason })),
    onSuccess: () => {
      toast.success('Expense voided with ledger reversal');
      setVoidTarget(null);
      setVoidReason('');
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const summary = query.data?.summary || {};

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle="Operating vs Capital expenses with idempotent deduplication for Rohit's fuel, maintenance, and spare parts records"
        actions={
          <Button icon={Plus} onClick={() => setOpen(true)}>
            Record Expense
          </Button>
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard
          title="Operating Expenses (Filtered)"
          value={formatINR(summary.totalOperating)}
          subtitle="Included in operating surplus"
          icon={Receipt}
          tone="warning"
        />
        <StatCard
          title="Capital Expenditure (Filtered)"
          value={formatINR(summary.totalCapital)}
          subtitle="Excluded from operating running costs"
          icon={Landmark}
          tone="info"
        />
      </div>

      {unpostedFuel.length > 0 && (
        <div className="mb-5">
          <h2 className="mb-2 text-[14px] font-semibold text-ink">
            Unposted Fuel Logs from Rohit Module ({unpostedFuel.length})
          </h2>
          <DataTable
            data={unpostedFuel}
            columns={[
              { key: 'fuelLogCode', label: 'Fuel Log #' },
              { key: 'equipmentCode', label: 'Equipment', render: (r) => r.equipmentCode || '—' },
              { key: 'litres', label: 'Litres', align: 'right' },
              { key: 'unitPrice', label: 'Rate/L', align: 'right', render: (r) => formatINR(r.unitPrice) },
              { key: 'totalCost', label: 'Total', align: 'right', render: (r) => formatINR(r.totalCost) },
              { key: 'filledAt', label: 'Filled', render: (r) => formatDateIST(r.filledAt) },
              {
                key: 'sync',
                label: '',
                align: 'right',
                render: (r) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={syncFuelMut.isPending && syncFuelMut.variables === r.id}
                    onClick={() => syncFuelMut.mutate(r.id)}
                  >
                    Sync to Expense
                  </Button>
                ),
              },
            ]}
          />
        </div>
      )}

      <FilterBar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search expense #, vendor, source..." />
        <div className="w-48">
          <Select
            value={category}
            onChange={(e) => { setCategory(e.target.value); setPage(1); }}
            placeholder="All Categories"
            options={CATEGORIES.map((c) => ({ value: c, label: c.replace(/_/g, ' ') }))}
          />
        </div>
        <div className="w-44">
          <Select
            value={expenseClass}
            onChange={(e) => { setExpenseClass(e.target.value); setPage(1); }}
            placeholder="All Classes"
            options={[
              { value: 'OPERATING', label: 'Operating' },
              { value: 'CAPITAL', label: 'Capital (CAPEX)' },
            ]}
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
            columns={[
              { key: 'expenseNumber', label: 'Expense #' },
              { key: 'expenseDate', label: 'Date (IST)', render: (r) => formatDateIST(r.expenseDate) },
              { key: 'category', label: 'Category', render: (r) => r.category.replace(/_/g, ' ') },
              { key: 'expenseClass', label: 'Class', render: (r) => <StatusBadge status={r.expenseClass} /> },
              { key: 'equipmentCodeSnapshot', label: 'Equipment', render: (r) => r.equipmentCodeSnapshot || '—' },
              { key: 'sourceModule', label: 'Source', render: (r) => r.sourceRecordId ? `${r.sourceModule}:${r.sourceRecordId}` : r.sourceModule },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => formatINR(r.amount) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'actions',
                label: '',
                align: 'right',
                render: (r) =>
                  r.status !== 'VOIDED' ? (
                    <Button variant="ghost" size="sm" icon={Ban} onClick={() => { setVoidTarget(r); setVoidReason(''); }}>
                      Void
                    </Button>
                  ) : null,
              },
            ]}
          />
          <Pagination
            page={query.data?.pagination?.page || 1}
            totalPages={query.data?.pagination?.totalPages || 1}
            total={query.data?.pagination?.total || 0}
            limit={query.data?.pagination?.limit || 20}
            onPageChange={setPage}
          />
        </>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Record / Ingest Expense"
        description="Duplicate (sourceModule + sourceRecordId) pairs are blocked automatically with HTTP 409."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              loading={createMut.isPending}
              onClick={() =>
                createMut.mutate({
                  ...form,
                  amount: Number(form.amount),
                  quantity: form.quantity ? Number(form.quantity) : null,
                  unitCost: form.unitCost ? Number(form.unitCost) : null,
                  expenseDate: new Date(form.expenseDate).toISOString(),
                  sourceRecordId: form.sourceRecordId || null,
                  equipmentCodeSnapshot: form.equipmentCodeSnapshot || null,
                  equipmentNameSnapshot: form.equipmentNameSnapshot || null,
                  expenseClass: form.category === 'EQUIPMENT_PURCHASE' ? 'CAPITAL' : form.expenseClass,
                })
              }
            >
              Save Expense
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Select
              label="Category"
              required
              value={form.category}
              onChange={(e) => {
                const cat = e.target.value;
                const autoUnit =
                  cat === 'DIESEL'
                    ? 'L'
                    : cat === 'SPARE_PARTS'
                    ? 'PCS'
                    : cat === 'OPERATOR_WAGES'
                    ? 'hrs'
                    : cat === 'MAINTENANCE' || cat === 'REPAIRS'
                    ? 'job'
                    : 'unit';
                setForm({
                  ...form,
                  category: cat,
                  unitLabel: autoUnit,
                  expenseClass: cat === 'EQUIPMENT_PURCHASE' ? 'CAPITAL' : 'OPERATING',
                });
              }}
              options={CATEGORIES.map((c) => ({ value: c, label: c.replace(/_/g, ' ') }))}
            />
            <Select
              label="Expense Class"
              value={form.expenseClass}
              onChange={(e) => setForm({ ...form, expenseClass: e.target.value })}
              options={[
                { value: 'OPERATING', label: 'Operating Expense' },
                { value: 'CAPITAL', label: 'Capital Expenditure (CAPEX)' },
              ]}
            />
            <Input
              label="Expense Date"
              type="date"
              required
              value={form.expenseDate}
              onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Amount (₹)"
              type="number"
              step="0.01"
              required
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
            <Input
              label={`Quantity (${form.unitLabel || (form.category === 'DIESEL' ? 'L' : form.category === 'SPARE_PARTS' ? 'PCS' : 'units')})`}
              type="number"
              step="0.01"
              placeholder={form.category === 'DIESEL' ? 'e.g. 25' : form.category === 'SPARE_PARTS' ? 'e.g. 3' : 'e.g. 1'}
              value={form.quantity}
              onChange={(e) => {
                const qty = e.target.value;
                const uc = Number(form.unitCost || 0);
                setForm({
                  ...form,
                  quantity: qty,
                  ...(qty && uc ? { amount: String((Number(qty) * uc).toFixed(2)) } : {}),
                });
              }}
            />
            <Input
              label={`Unit Cost (₹ / ${form.unitLabel || (form.category === 'DIESEL' ? 'L' : form.category === 'SPARE_PARTS' ? 'PCS' : 'unit')})`}
              type="number"
              step="0.01"
              placeholder={form.category === 'DIESEL' ? 'e.g. 95' : 'Optional'}
              value={form.unitCost}
              onChange={(e) => {
                const uc = e.target.value;
                const qty = Number(form.quantity || 0);
                setForm({
                  ...form,
                  unitCost: uc,
                  ...(qty && uc ? { amount: String((qty * Number(uc)).toFixed(2)) } : {}),
                });
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Source Module"
              value={form.sourceModule}
              onChange={(e) => setForm({ ...form, sourceModule: e.target.value })}
              options={['MANUAL', 'ROHIT_FUEL', 'ROHIT_MAINTENANCE', 'ROHIT_SPARES'].map((s) => ({ value: s, label: s }))}
            />
            <Input label="Source Record ID (Dedup Key)" placeholder="FUEL-001" value={form.sourceRecordId} onChange={(e) => setForm({ ...form, sourceRecordId: e.target.value })} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Equipment Code" placeholder="TR-001" value={form.equipmentCodeSnapshot} onChange={(e) => setForm({ ...form, equipmentCodeSnapshot: e.target.value })} />
            <Input label="Vendor" value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} />
            <Input label="Bill / Voucher #" value={form.billNumber} onChange={(e) => setForm({ ...form, billNumber: e.target.value })} />
          </div>

          <Textarea label="Description" required rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title={`Void Expense ${voidTarget?.expenseNumber || ''}`}
        message="This marks the expense as voided and posts an offsetting ledger credit."
        confirmLabel="Void Expense"
        loading={voidMut.isPending}
        onConfirm={() => voidMut.mutate({ id: voidTarget.id, reason: voidReason })}
      >
        <Textarea label="Reason" required value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
      </ConfirmDialog>
    </div>
  );
}
