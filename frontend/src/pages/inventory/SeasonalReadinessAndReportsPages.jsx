import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Printer, ShieldCheck, AlertTriangle, Wrench, Boxes, ShoppingCart } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateIST, extractErrorMessage, humanizeEnum } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  DataTable,
  Button,
  Select,
  Input,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export function SeasonalReadinessPage() {
  const [season, setSeason] = useState('kharif');
  const q = useQuery({
    queryKey: ['seasonal-readiness', season],
    queryFn: () => unwrap(api.get('/inventory/seasonal-readiness', { params: { season } })),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const d = q.data;
  const s = d.summary;

  return (
    <div>
      <PageHeader
        title="Seasonal Equipment Readiness"
        subtitle={
          season === 'kharif'
            ? 'Pre-Monsoon Soybean Sowing Readiness Check'
            : 'Pre-Winter Wheat Harvesting Readiness Check'
        }
        actions={
          <div className="flex flex-wrap gap-2 no-print">
            <Select
              value={season}
              onChange={(e) => setSeason(e.target.value)}
              className="w-56"
              options={[
                { value: 'kharif', label: 'Monsoon — Soybean (Kharif)' },
                { value: 'rabi', label: 'Winter — Wheat (Rabi)' },
              ]}
            />
            <Button variant="outline" icon={Printer} onClick={() => window.print()}>
              Print Report
            </Button>
          </div>
        }
      />

      <div className="mb-4 rounded-card border border-border bg-card p-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-[12px] font-medium uppercase tracking-wide text-muted">Fleet Readiness Score</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-3xl font-semibold text-ink">{d.readinessScore}%</span>
              <span className="text-[13px] text-muted">
                ({s.readyForSeason} of {s.totalOperationalFleet} non-retired assets ready)
              </span>
            </div>
            <p className="mt-1 text-[11px] text-muted">Formula: <code>{d.formula}</code></p>
          </div>
          <StatusBadge
            status={d.readinessScore >= 85 ? 'ACTIVE' : d.readinessScore >= 60 ? 'PENDING' : 'BREAKDOWN'}
            label={d.readinessScore >= 85 ? 'Ready' : d.readinessScore >= 60 ? 'Attention Needed' : 'Action Required'}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Ready Equipment" value={s.readyForSeason} icon={ShieldCheck} tone="success" />
        <StatCard title="Overdue Maintenance" value={s.overdueMaintenance} subtitle={`${s.upcomingMaintenance} upcoming`} icon={Wrench} tone={s.overdueMaintenance > 0 ? 'danger' : 'success'} />
        <StatCard title="Broken / Waiting Parts" value={s.brokenEquipment} subtitle={`${s.repairsWaitingForParts} waiting for parts`} icon={AlertTriangle} tone={s.brokenEquipment > 0 ? 'danger' : 'success'} />
        <StatCard title="Critical Spare Shortages" value={s.criticalSpareShortages} subtitle={`${s.pendingPurchaseOrders} pending PO(s)`} icon={Boxes} tone={s.criticalSpareShortages > 0 ? 'warning' : 'success'} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Overdue & Due Maintenance</h2>
          <DataTable
            data={d.overdueMaintenanceItems}
            emptyTitle="No overdue maintenance items"
            columns={[
              { key: 'equipmentCode', label: 'Machine', render: (r) => <span className="font-medium">{r.equipmentCode}</span> },
              { key: 'title', label: 'Service' },
              { key: 'hours', label: 'Current / Due', render: (r) => `${r.currentHours} / ${r.nextDueHours} hrs` },
              { key: 'overdueHours', label: 'Overdue', render: (r) => <span className="font-semibold text-danger">{r.overdueHours} hrs</span> },
            ]}
          />
        </div>
        <div>
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Critical Spare Parts Shortages</h2>
          <DataTable
            data={d.criticalShortages}
            emptyTitle="No spare part shortages"
            columns={[
              { key: 'partCode', label: 'Code', render: (r) => <span className="font-medium">{r.partCode}</span> },
              { key: 'name', label: 'Part' },
              { key: 'stock', label: 'Current / Min', render: (r) => `${r.currentStock} / ${r.minStock} ${r.unit}` },
              { key: 'reorderQuantity', label: 'Reorder Qty', render: (r) => `${r.reorderQuantity} ${r.unit}` },
            ]}
          />
        </div>
      </div>

      <div className="mt-6">
        <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-ink">
          <ShoppingCart className="h-4 w-4 text-primary" /> Pending Purchase Orders
        </h2>
        <DataTable
          data={d.pendingPurchaseOrders}
          emptyTitle="No pending purchase orders"
          columns={[
            { key: 'poCode', label: 'PO Code', render: (r) => <span className="font-medium">{r.poCode}</span> },
            { key: 'supplier', label: 'Supplier' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'expectedDate', label: 'Expected', render: (r) => formatDateIST(r.expectedDate) },
            { key: 'totalAmount', label: 'Amount', render: (r) => formatINR(r.totalAmount) },
          ]}
        />
      </div>
    </div>
  );
}

const REPORT_OPTIONS = [
  { value: 'equipment-inventory', label: 'Equipment Inventory' },
  { value: 'equipment-condition', label: 'Equipment Condition' },
  { value: 'equipment-service-history', label: 'Equipment Service History' },
  { value: 'tool-custody', label: 'Portable Tool Custody (Active)' },
  { value: 'tool-rental-history', label: 'Tool Rental History' },
  { value: 'overdue-tools', label: 'Overdue Tool Rentals' },
  { value: 'tool-damage-history', label: 'Tool Damage History' },
  { value: 'deposit-settlement', label: 'Deposit Settlement Status' },
  { value: 'fuel-logs', label: 'Fuel Logs' },
  { value: 'machine-fuel-expenses', label: 'Machine-Wise Fuel Expenses' },
  { value: 'engine-hour-history', label: 'Engine-Hour History' },
  { value: 'upcoming-maintenance', label: 'Upcoming & Due Maintenance' },
  { value: 'overdue-maintenance', label: 'Overdue Maintenance' },
  { value: 'breakdown-history', label: 'Breakdown History' },
  { value: 'repair-history', label: 'Repair History & Costs' },
  { value: 'spare-parts-stock', label: 'Spare Parts Inventory' },
  { value: 'low-stock', label: 'Low-Stock & Out-of-Stock Parts' },
  { value: 'stock-movements', label: 'Stock Movement History' },
  { value: 'supplier-purchases', label: 'Supplier Purchases (POs)' },
];

export function InventoryReportsPage() {
  const toast = useToast();
  const [reportType, setReportType] = useState('equipment-inventory');
  const [period, setPeriod] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const params = {
    ...(period && period !== 'custom' ? { period } : {}),
    ...(period === 'custom' && from ? { from } : {}),
    ...(period === 'custom' && to ? { to } : {}),
  };

  const q = useQuery({
    queryKey: ['inv-report', reportType, params],
    queryFn: () => unwrap(api.get(`/inventory-reports/${reportType}`, { params })),
  });

  const handleDownloadCsv = async () => {
    try {
      const res = await api.get(`/inventory-reports/${reportType}`, {
        params: { ...params, format: 'csv' },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8;' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${reportType}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Exported ${reportType}.csv`);
    } catch (e) {
      toast.error(extractErrorMessage(e));
    }
  };

  const rawRows = Array.isArray(q.data) ? q.data : [];
  const sample = rawRows[0] || {};
  const displayCols = Object.keys(sample)
    .filter((k) => !['photoUrls', 'checklist', 'id', 'equipmentTypeId', 'supplierId', 'toolRentalId', 'depositId'].includes(k))
    .slice(0, 8)
    .map((key) => ({
      key,
      label: humanizeEnum(key),
      render: (r) => {
        const val = r[key];
        if (val === null || val === undefined) return '—';
        if (typeof val === 'object') return val.equipmentCode || val.partCode || val.poCode || val.rentalCode || val.name || '—';
        if (String(key).toLowerCase().includes('date') || String(key).endsWith('At')) return formatDateIST(val);
        return String(val);
      },
    }));

  return (
    <div>
      <PageHeader
        title="Inventory & Maintenance Reports"
        subtitle="19 authoritative PostgreSQL-backed operational reports with period filters, print view, and CSV export."
        actions={
          <div className="flex flex-wrap gap-2 no-print">
            <Button variant="outline" icon={Printer} onClick={() => window.print()}>Print</Button>
            <Button icon={Download} onClick={handleDownloadCsv} disabled={!rawRows.length}>Export CSV</Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-card border border-border bg-card p-4 no-print">
        <Select
          label="Report"
          value={reportType}
          onChange={(e) => setReportType(e.target.value)}
          className="w-72"
          options={REPORT_OPTIONS}
        />
        <Select
          label="Period"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          className="w-44"
          placeholder="All Time"
          options={[
            { value: 'today', label: 'Today' },
            { value: 'week', label: 'This Week' },
            { value: 'month', label: 'This Month' },
            { value: 'season', label: 'This Season' },
            { value: 'custom', label: 'Custom Range' },
          ]}
        />
        {period === 'custom' && (
          <>
            <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          </>
        )}
      </div>

      {q.error ? (
        <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />
      ) : (
        <DataTable
          loading={q.isLoading}
          data={rawRows}
          columns={displayCols.length ? displayCols : [{ key: 'empty', label: 'Data' }]}
          emptyTitle="No rows for this report and filter"
        />
      )}
    </div>
  );
}
