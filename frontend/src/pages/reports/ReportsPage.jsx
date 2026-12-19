import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  DateRangePicker,
  Button,
  DataTable,
  StatCard,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatINR, todayIstIso, humanizeKey } from '../../utils/format.js';

const REPORTS = [
  { id: 'daily-summary', label: 'Daily Summary' },
  { id: 'weekly-summary', label: 'Weekly Summary' },
  { id: 'seasonal-summary', label: 'Seasonal Summary' },
  { id: 'soybean-season', label: 'Soybean Season' },
  { id: 'wheat-season', label: 'Wheat Season' },
  { id: 'seasonal-comparison', label: 'Seasonal Comparison' },
  { id: 'revenue', label: 'Revenue Report' },
  { id: 'service-revenue', label: 'Service Revenue' },
  { id: 'village-revenue', label: 'Village Revenue' },
  { id: 'farmer-revenue', label: 'Farmer Revenue' },
  { id: 'collections', label: 'Collection Report' },
  { id: 'cash-movement', label: 'Cash Movement' },
  { id: 'outstanding', label: 'Outstanding Receivables' },
  { id: 'village-dues', label: 'Village-Wise Dues' },
  { id: 'expense-summary', label: 'Expense Summary' },
  { id: 'machine-profitability', label: 'Equipment Profitability' },
  { id: 'machine-revenue', label: 'Machine Revenue' },
  { id: 'machine-costs', label: 'Machine Running Costs' },
  { id: 'machine-utilization', label: 'Equipment Utilization' },
  { id: 'idle-equipment', label: 'Idle Equipment' },
  { id: 'fuel-costs', label: 'Fuel Expense Report' },
  { id: 'maintenance-expenses', label: 'Maintenance Expenses' },
  { id: 'breakdown-costs', label: 'Breakdown Repair Costs' },
  { id: 'operator-payroll', label: 'Operator Payroll' },
  { id: 'loans-subsidies', label: 'Loans & Subsidies' },
  { id: 'emi-schedule', label: 'EMI Schedule' },
  { id: 'subsidy-claims', label: 'Subsidy Claims' },
  { id: 'deposit-liabilities', label: 'Deposit Liabilities' },
  { id: 'deposit-refunds', label: 'Deposit Refunds' },
];

export default function ReportsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const canExport = hasPermission(user, ['reports:export']);
  const [selectedType, setSelectedType] = useState('revenue');
  const [dateFilter, setDateFilter] = useState({
    period: 'season',
    startDate: todayIstIso(),
    endDate: todayIstIso(),
  });

  const params = { period: dateFilter.period };
  if (dateFilter.period === 'custom' && dateFilter.startDate && dateFilter.endDate) {
    params.startDate = dateFilter.startDate;
    params.endDate = dateFilter.endDate;
  }

  const query = useQuery({
    queryKey: ['report', selectedType, dateFilter.period, dateFilter.startDate, dateFilter.endDate],
    queryFn: () => unwrap(api.get(`/reports/${selectedType}`, { params })),
    enabled: dateFilter.period !== 'custom' || Boolean(dateFilter.startDate && dateFilter.endDate),
  });

  const handleExportCsv = async () => {
    try {
      const res = await api.get(`/reports/${selectedType}/export`, { params, responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8;' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `dharti-${selectedType}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('CSV exported successfully');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const report = query.data;
  const summaryEntries = Object.entries(report?.summary || {}).filter(
    ([, val]) => typeof val === 'number' || typeof val === 'string'
  );

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        subtitle={
          report?.filter
            ? `${REPORTS.find((r) => r.id === selectedType)?.label} · ${report.filter.label} (${report.filter.startDateIst} to ${report.filter.endDateIst})`
            : `${REPORTS.length} standardized ERP reports with CSV export and printable layout`
        }
        actions={
          <>
            <DateRangePicker
              period={dateFilter.period}
              startDate={dateFilter.startDate}
              endDate={dateFilter.endDate}
              onChange={setDateFilter}
            />
            {canExport && (
              <Button variant="outline" icon={Download} onClick={handleExportCsv}>
                Export CSV
              </Button>
            )}
            <Button icon={Printer} onClick={() => window.print()}>
              Print
            </Button>
          </>
        }
      />

      <div className="mb-5 flex flex-wrap gap-2 no-print">
        {REPORTS.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setSelectedType(r.id)}
            className={`rounded-btn border px-3 py-1.5 text-[13px] font-medium transition-colors ${
              selectedType === r.id
                ? 'border-primary bg-primary text-white'
                : 'border-border bg-card text-ink hover:bg-secondary/40'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {report?.note && (
        <div className="mb-4 rounded-btn border border-info/25 bg-[#eff6ff] px-4 py-2.5 text-[13px] text-ink">
          {report.note}
        </div>
      )}

      {summaryEntries.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {summaryEntries.map(([k, v]) => {
            const isMoney = /totalCollections|operatingExpenses|operatingSurplus|totalInflow|totalOutflow|netCashMovement|totalOperating|totalCapital|revenueDiff|expenseDiff|surplusDiff|totalInterest|revenue|amount|cost|due|paid|outstanding|payroll|cash|upi|principal|subsidy|collected/i.test(k);
            return (
              <StatCard
                key={k}
                title={humanizeKey(k)}
                value={typeof v === 'number' && isMoney ? formatINR(v) : String(v)}
              />
            );
          })}
        </div>
      )}

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={report?.rows || []}
          rowKey={(_row, idx) => idx}
          emptyTitle="No data for selected report and period"
          columns={(report?.columns || []).map((c) => ({
            key: c.key,
            label: c.label,
            align: /INR|Amount|Paid|Due|Balance|Revenue|Cost|Hours|Acres|Litres/i.test(c.label) ? 'right' : 'left',
            render: (row) =>
              typeof row[c.key] === 'number' && /\(INR\)/i.test(c.label)
                ? formatINR(row[c.key])
                : row[c.key] ?? '—',
          }))}
        />
      )}
    </div>
  );
}
