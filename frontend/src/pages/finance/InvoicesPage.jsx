import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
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
  Textarea,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, todayIstIso } from '../../utils/format.js';

const EMPTY_LINE = {
  sourceType: 'JOB',
  sourceId: '',
  serviceName: 'Tractor + Rotavator',
  billingUnit: 'HOUR',
  quantity: '4',
  unitRate: '1000',
  primaryEquipmentCode: '',
  attachmentEquipmentCode: '',
  groupRateApplied: false,
  discountAmount: '0',
  isVerifiedWork: true,
};

export default function InvoicesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const [form, setForm] = useState({
    farmerId: '',
    farmerNameSnapshot: '',
    villageNameSnapshot: '',
    dueDate: '',
    expectedMandiDate: '',
    invoiceDiscountAmount: '0',
    securityDepositCollected: '0',
    notes: '',
    applyTax: true,
    items: [{ ...EMPTY_LINE }],
  });

  const query = useQuery({
    queryKey: ['invoices', page, search, statusFilter],
    queryFn: () =>
      unwrap(
        api.get('/finance/invoices', {
          params: { page, limit: 20, search: search || undefined, status: statusFilter || undefined },
        })
      ),
  });

  const taxSettingsQuery = useQuery({
    queryKey: ['tax-config-preview'],
    queryFn: async () => {
      const data = await unwrap(api.get('/admin/settings'));
      return (data?.items || []).find((s) => s.key === 'tax_config')?.value || null;
    },
    staleTime: 60 * 1000,
    retry: false,
  });
  const configuredGstRate = Number(taxSettingsQuery.data?.agriculturalHireGstRate ?? 0);

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/invoices', payload)),
    onSuccess: (inv) => {
      toast.success(`Invoice ${inv.invoiceNumber} issued`);
      setCreateOpen(false);
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      navigate(`/finance/invoices/${inv.id}`);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const updateLine = (idx, field, val) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((it, i) => (i === idx ? { ...it, [field]: val } : it)),
    }));
  };

  const handleCreate = () => {
    createMut.mutate({
      farmerId: form.farmerId,
      farmerNameSnapshot: form.farmerNameSnapshot,
      villageNameSnapshot: form.villageNameSnapshot || null,
      dueDate: form.dueDate ? new Date(form.dueDate).toISOString() : null,
      expectedMandiDate: form.expectedMandiDate ? new Date(form.expectedMandiDate).toISOString() : null,
      invoiceDiscountAmount: Number(form.invoiceDiscountAmount || 0),
      securityDepositCollected: Number(form.securityDepositCollected || 0),
      applyTax: form.applyTax,
      notes: form.notes || null,
      items: form.items.map((it) => ({
        ...it,
        quantity: Number(it.quantity),
        unitRate: Number(it.unitRate),
        discountAmount: Number(it.discountAmount || 0),
        sourceId: it.sourceId || null,
        primaryEquipmentCode: it.primaryEquipmentCode || null,
        attachmentEquipmentCode: it.attachmentEquipmentCode || null,
      })),
    });
  };

  const previewSubtotal = form.items.reduce((acc, it) => {
    const gross = Number(it.quantity || 0) * Number(it.unitRate || 0);
    const disc = Number(it.discountAmount || 0);
    return acc + (it.sourceType === 'DISCOUNT' ? -gross : Math.max(0, gross - disc));
  }, 0);
  const previewTaxable = Math.max(0, previewSubtotal - Number(form.invoiceDiscountAmount || 0));
  const previewTax = form.applyTax ? (previewTaxable * configuredGstRate) / 100 : 0;
  const previewTotal = previewTaxable + previewTax;

  return (
    <div>
      <PageHeader
        title="Invoices & Billing"
        subtitle="Verified-work billing with rate snapshots, consolidated invoices, configurable GST rules, and duplicate prevention"
        actions={
          <Button icon={Plus} onClick={() => setCreateOpen(true)}>
            Generate Invoice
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
          placeholder="Search invoice #, farmer, village..."
        />
        <div className="w-48">
          <Select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            placeholder="All Statuses"
            options={['ISSUED', 'PARTIALLY_PAID', 'PAID', 'ADJUSTED', 'CANCELLED'].map((s) => ({
              value: s,
              label: s.replace(/_/g, ' '),
            }))}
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
            onRowClick={(row) => navigate(`/finance/invoices/${row.id}`)}
            emptyTitle="No invoices generated yet"
            emptyDescription="Create an invoice from verified completed jobs or tool rentals."
            columns={[
              { key: 'invoiceNumber', label: 'Invoice #' },
              { key: 'farmerNameSnapshot', label: 'Farmer' },
              { key: 'villageNameSnapshot', label: 'Village', render: (r) => r.villageNameSnapshot || '—' },
              { key: 'billingType', label: 'Type', render: (r) => <StatusBadge status={r.billingType} /> },
              { key: 'issuedAt', label: 'Issued (IST)', render: (r) => formatDateIST(r.issuedAt) },
              { key: 'totalAmount', label: 'Total', align: 'right', render: (r) => formatINR(r.totalAmount) },
              { key: 'outstandingAmount', label: 'Outstanding', align: 'right', render: (r) => formatINR(r.outstandingAmount) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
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
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Generate Invoice from Verified Work"
        description="Backend enforces farmer verification, prevents double billing by sourceId, and calculates all amounts & tax server-side."
        size="xl"
        footer={
          <>
            <div className="mr-auto text-[13px] text-muted">
              Estimated total (GST {form.applyTax ? configuredGstRate : 0}%, server computes final):{' '}
              <span className="font-semibold text-ink">{formatINR(previewTotal)}</span>
            </div>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button loading={createMut.isPending} onClick={handleCreate}>
              Issue Invoice
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Farmer ID (from Udit)"
              required
              placeholder="FRM-1001"
              value={form.farmerId}
              onChange={(e) => setForm({ ...form, farmerId: e.target.value })}
            />
            <Input
              label="Farmer Name"
              required
              placeholder="Ramesh Patel"
              value={form.farmerNameSnapshot}
              onChange={(e) => setForm({ ...form, farmerNameSnapshot: e.target.value })}
            />
            <Input
              label="Village"
              placeholder="Village A"
              value={form.villageNameSnapshot}
              onChange={(e) => setForm({ ...form, villageNameSnapshot: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Input label="Due Date" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            <Input
              label="Expected Mandi Date"
              type="date"
              value={form.expectedMandiDate}
              onChange={(e) => setForm({ ...form, expectedMandiDate: e.target.value })}
            />
            <Input
              label="Invoice Discount (₹)"
              type="number"
              min="0"
              value={form.invoiceDiscountAmount}
              onChange={(e) => setForm({ ...form, invoiceDiscountAmount: e.target.value })}
            />
            <Input
              label="Security Deposit (Liability ₹)"
              type="number"
              min="0"
              helperText="Excluded from revenue"
              value={form.securityDepositCollected}
              onChange={(e) => setForm({ ...form, securityDepositCollected: e.target.value })}
            />
          </div>

          <div className="rounded-card border border-border bg-app-bg/60 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-ink">Line Items</h3>
              <Button
                variant="secondary"
                size="sm"
                icon={Plus}
                onClick={() => setForm((p) => ({ ...p, items: [...p.items, { ...EMPTY_LINE, workDate: todayIstIso() }] }))}
              >
                Add Line
              </Button>
            </div>
            <div className="space-y-3">
              {form.items.map((line, idx) => (
                <div key={idx} className="rounded-btn border border-border bg-card p-3 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                    <Select
                      label="Source Type"
                      value={line.sourceType}
                      onChange={(e) => updateLine(idx, 'sourceType', e.target.value)}
                      options={['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE', 'DISCOUNT'].map((s) => ({ value: s, label: s }))}
                    />
                    <Input
                      label="Source ID"
                      placeholder="JOB-1001"
                      value={line.sourceId}
                      onChange={(e) => updateLine(idx, 'sourceId', e.target.value)}
                    />
                    <div className="sm:col-span-2">
                      <Input
                        label="Service Name"
                        value={line.serviceName}
                        onChange={(e) => updateLine(idx, 'serviceName', e.target.value)}
                      />
                    </div>
                    <Select
                      label="Unit"
                      value={line.billingUnit}
                      onChange={(e) => updateLine(idx, 'billingUnit', e.target.value)}
                      options={['HOUR', 'ACRE', 'DAY', 'FIXED'].map((u) => ({ value: u, label: u }))}
                    />
                    <div className="flex items-end gap-2">
                      <Input
                        label="Qty"
                        type="number"
                        step="0.01"
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, 'quantity', e.target.value)}
                      />
                      {form.items.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))
                          }
                          className="mb-2 rounded-btn p-2 text-danger hover:bg-[#fef2f2]"
                          title="Remove line"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                    <Input
                      label="Unit Rate (₹)"
                      type="number"
                      step="0.01"
                      value={line.unitRate}
                      onChange={(e) => updateLine(idx, 'unitRate', e.target.value)}
                    />
                    <Input
                      label="Line Discount (₹)"
                      type="number"
                      step="0.01"
                      value={line.discountAmount}
                      onChange={(e) => updateLine(idx, 'discountAmount', e.target.value)}
                    />
                    <Input
                      label="Primary Equip Code"
                      placeholder="TR-001"
                      value={line.primaryEquipmentCode}
                      onChange={(e) => updateLine(idx, 'primaryEquipmentCode', e.target.value)}
                    />
                    <Input
                      label="Attachment Code"
                      placeholder="SD-001"
                      value={line.attachmentEquipmentCode}
                      onChange={(e) => updateLine(idx, 'attachmentEquipmentCode', e.target.value)}
                    />
                    <div className="flex flex-col justify-end gap-1.5 pb-1">
                      <label className="flex items-center gap-2 text-[12px] text-ink">
                        <input
                          type="checkbox"
                          className="accent-[#287A50]"
                          checked={line.isVerifiedWork}
                          onChange={(e) => updateLine(idx, 'isVerifiedWork', e.target.checked)}
                        />
                        Verified Work (Ritesh)
                      </label>
                      <label className="flex items-center gap-2 text-[12px] text-ink">
                        <input
                          type="checkbox"
                          className="accent-[#287A50]"
                          checked={line.groupRateApplied}
                          onChange={(e) => updateLine(idx, 'groupRateApplied', e.target.checked)}
                        />
                        Group Rate Applied
                      </label>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <Textarea label="Notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
