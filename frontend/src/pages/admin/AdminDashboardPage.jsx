import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  TrendingUp,
  Wallet,
  Receipt,
  Fuel,
  Wrench,
  CalendarClock,
  Landmark,
  BadgePercent,
  CheckCircle2,
  Tractor,
  AlertTriangle,
  Users,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { api, unwrap } from '../../services/api.js';
import {
  PageHeader,
  DateRangePicker,
  StatCard,
  ChartCard,
  DataTable,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
  Button,
} from '../../components/shared/index.js';
import { formatINR, formatDateIST, extractErrorMessage, todayIstIso } from '../../utils/format.js';

function IntegrationChip({ label, status }) {
  if (status?.connected) {
    return <StatusBadge status="LIVE" label={`${label}: Connected`} tone="success" />;
  }
  if (status?.partial) {
    return <StatusBadge status="PARTIAL" label={`${label}: Partial DB`} tone="warning" />;
  }
  return <StatusBadge status="PENDING" label={`${label}: Awaiting Schema`} tone="warning" />;
}

export default function AdminDashboardPage({ endpoint = '/dashboard/owner', title = 'Owner Dashboard', subtitle }) {
  const navigate = useNavigate();
  const [dateFilter, setDateFilter] = useState({
    period: 'season',
    startDate: todayIstIso(),
    endDate: todayIstIso(),
  });

  const query = useQuery({
    queryKey: ['dashboard', endpoint, dateFilter.period, dateFilter.startDate, dateFilter.endDate],
    queryFn: () => {
      const params = { period: dateFilter.period };
      if (dateFilter.period === 'custom' && dateFilter.startDate && dateFilter.endDate) {
        params.startDate = dateFilter.startDate;
        params.endDate = dateFilter.endDate;
      }
      return unwrap(api.get(endpoint, { params }));
    },
    enabled: dateFilter.period !== 'custom' || Boolean(dateFilter.startDate && dateFilter.endDate),
  });

  const data = query.data;
  const pm = data?.periodMetrics || {};
  const ls = data?.liveSnapshots || {};
  const integration = data?.integrationStatus || {};

  const showUpstreamValue = (val) => (val === null || val === undefined ? 'Awaiting DB' : String(val));

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={
          subtitle ||
          (data?.filter
            ? `Period window: ${data.filter.label} (${data.filter.startDateIst} to ${data.filter.endDateIst}, IST)`
            : 'Real-time financial and operational overview for Dharti Agri Rentals')
        }
        actions={
          <DateRangePicker
            period={dateFilter.period}
            startDate={dateFilter.startDate}
            endDate={dateFilter.endDate}
            onChange={setDateFilter}
          />
        }
      />

      {/* Upstream Module Integration Status */}
      {data && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-card border border-border bg-card px-4 py-3">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-muted mr-1">
            Live DB Integration:
          </span>
          <StatusBadge status="LIVE" label="Daksh (Admin/Finance): Connected" tone="success" />
          <IntegrationChip label="Udit (Booking/Fleet)" status={integration.udit_booking_fleet} />
          <IntegrationChip label="Ritesh (Operator)" status={integration.ritesh_operator} />
          <IntegrationChip label="Rohit (Inventory/Maint)" status={integration.rohit_assets_maintenance} />
        </div>
      )}

      {query.isLoading && <LoadingSkeleton rows={4} variant="cards" />}
      {query.isError && (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      )}

      {data && (
        <div className="space-y-6">
          {/* SECTION 1: PERIOD-BASED METRICS */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Period Performance</h2>
                <StatusBadge status="ISSUED" label={data.filter.label} tone="info" />
              </div>
              <p className="text-[12px] text-muted">
                All KPIs below strictly share the selected IST reporting filter
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                title="Total Earned Revenue"
                value={formatINR(pm.earnedRevenue)}
                subtitle={`${pm.invoiceCount || 0} invoices issued`}
                icon={IndianRupee}
              />
              <StatCard
                title="Cash & UPI Collections"
                value={formatINR(pm.totalCollections)}
                subtitle={`Cash ${formatINR(pm.cashCollections)} · UPI ${formatINR(pm.upiCollections)}`}
                icon={Wallet}
                tone="success"
              />
              <StatCard
                title="Operating Expenses"
                value={formatINR(pm.operatingExpenses)}
                subtitle={`CAPEX excluded: ${formatINR(pm.capitalExpenses)}`}
                icon={Receipt}
                tone="warning"
              />
              <StatCard
                title="Operating Surplus"
                value={formatINR(pm.operatingSurplus)}
                subtitle="Earned revenue − operating expenses"
                icon={TrendingUp}
                tone={pm.operatingSurplus >= 0 ? 'success' : 'danger'}
              />
              <StatCard
                title="Fuel Expenses (Period)"
                value={formatINR(pm.fuelExpenses)}
                subtitle={`Maint/Spares: ${formatINR(pm.maintenanceExpenses)}`}
                icon={Fuel}
                tone="warning"
              />
              <StatCard
                title="Completed Jobs (Period)"
                value={showUpstreamValue(pm.completedJobs)}
                subtitle={`${pm.billedHours || 0} billed machine hrs`}
                icon={CheckCircle2}
                tone={pm.completedJobs === null ? 'info' : 'success'}
              />
              <StatCard
                title="Equipment Utilization"
                value={
                  pm.equipmentUtilizationPercent !== null
                    ? `${pm.equipmentUtilizationPercent}%`
                    : 'Awaiting DB'
                }
                subtitle="Requires Udit/Ritesh available hrs"
                icon={Tractor}
                tone="info"
              />
              <StatCard
                title="Security Deposits (Liability)"
                value={formatINR(pm.depositLiabilitiesCollected)}
                subtitle="Excluded from rental revenue"
                icon={BadgePercent}
                tone="info"
              />
            </div>
          </section>

          {/* SECTION 2: LIVE SNAPSHOT METRICS */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Current Operational & Financial Position</h2>
                <StatusBadge status="ACTIVE" label="LIVE SNAPSHOT" tone="success" />
              </div>
              <p className="text-[12px] text-muted">
                Current point-in-time balances (not restricted to selected date filter)
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                title="Outstanding Receivables"
                value={formatINR(ls.outstandingReceivables)}
                subtitle={`Overdue: ${formatINR(ls.overdueReceivables)}`}
                icon={Wallet}
                tone={ls.overdueReceivables > 0 ? 'danger' : 'default'}
              />
              <StatCard
                title="Pending Operator Payroll"
                value={formatINR(ls.pendingOperatorPayroll)}
                subtitle={`${ls.pendingPayrollRuns || 0} draft/approved runs`}
                icon={Users}
                tone={ls.pendingOperatorPayroll > 0 ? 'warning' : 'default'}
              />
              <StatCard
                title="Active Loans Principal"
                value={formatINR(ls.outstandingLoanPrincipal)}
                subtitle={`${ls.activeLoanCount || 0} active · ${ls.overdueEmiCount || 0} overdue EMIs`}
                icon={Landmark}
                tone={ls.overdueEmiCount > 0 ? 'danger' : 'info'}
              />
              <StatCard
                title="Subsidy Claims Tracker"
                value={formatINR(ls.subsidyStatus?.receivedTotal || 0)}
                subtitle={`Received · Expected ${formatINR(ls.subsidyStatus?.expectedTotal || 0)}`}
                icon={BadgePercent}
                tone="success"
              />
              <StatCard
                title="Active Bookings"
                value={showUpstreamValue(ls.activeBookings)}
                subtitle="From Udit booking module"
                icon={CalendarClock}
                tone="info"
              />
              <StatCard
                title="Waitlisted Bookings"
                value={showUpstreamValue(ls.waitlistedBookings)}
                subtitle="Fair queue (FCFS)"
                icon={CalendarClock}
                tone="warning"
              />
              <StatCard
                title="Available / Maintenance Fleet"
                value={
                  ls.availableEquipment !== null
                    ? `${ls.availableEquipment} / ${ls.equipmentUnderMaintenance ?? 0}`
                    : 'Awaiting DB'
                }
                subtitle={ls.totalEquipment !== null ? `Out of ${ls.totalEquipment} machines` : 'From Udit/Rohit fleet'}
                icon={Wrench}
                tone="info"
              />
              <StatCard
                title="Overdue Tool Rentals"
                value={showUpstreamValue(ls.overdueToolRentals)}
                subtitle="From Rohit tool rentals"
                icon={AlertTriangle}
                tone={ls.overdueToolRentals > 0 ? 'danger' : 'info'}
              />
            </div>
          </section>

          {/* SECTION 3: CHARTS */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard
              title="Machine Revenue vs Running Cost"
              subtitle={`Policy: ${data.allocationPolicy?.mode} (${data.allocationPolicy?.primarySharePercent}% primary / ${data.allocationPolicy?.attachmentSharePercent}% attachment)`}
            >
              {(data.charts?.machinePerformance || []).length === 0 ? (
                <p className="py-12 text-center text-[13px] text-muted">
                  No billed equipment revenue or operating costs in this period yet.
                </p>
              ) : (
                <div className="h-[280px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.charts.machinePerformance}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="equipmentKey" tick={{ fill: '#64748B', fontSize: 12 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(val) => formatINR(val)} />
                      <Legend />
                      <Bar dataKey="revenue" name="Allocated Revenue" fill="#287A50" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="runningCost" name="Running Cost" fill="#D97706" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Receivables by Village"
              subtitle="Live snapshot of open farmer balances across villages"
            >
              {(data.charts?.receivablesByVillage || []).length === 0 ? (
                <p className="py-12 text-center text-[13px] text-muted">
                  No open receivables at this time.
                </p>
              ) : (
                <div className="h-[280px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.charts.receivablesByVillage} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis type="number" tick={{ fill: '#64748B', fontSize: 12 }} />
                      <YAxis type="category" dataKey="villageName" width={110} tick={{ fill: '#172B22', fontSize: 12 }} />
                      <Tooltip formatter={(val) => formatINR(val)} />
                      <Bar dataKey="amount" name="Outstanding" fill="#173F35" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>
          </div>

          {/* SECTION 4: UPCOMING EMIs & RECENT INVOICES */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-ink">Upcoming EMI Payments (Next 30 Days)</h3>
                <Button variant="ghost" size="sm" onClick={() => navigate('/finance/loans')}>
                  View Loans
                </Button>
              </div>
              <DataTable
                data={ls.upcomingEmis || []}
                emptyTitle="No EMIs due in the next 30 days"
                emptyDescription="Create or track equipment loans under Loans & EMI."
                columns={[
                  { key: 'loanNumber', label: 'Loan #' },
                  { key: 'equipmentName', label: 'Equipment' },
                  { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                  { key: 'totalEmi', label: 'EMI Amount', align: 'right', render: (r) => formatINR(r.totalEmi) },
                ]}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-ink">Recent Invoices</h3>
                <Button variant="ghost" size="sm" onClick={() => navigate('/finance/invoices')}>
                  View All
                </Button>
              </div>
              <DataTable
                data={data.recentInvoices || []}
                onRowClick={(row) => navigate(`/finance/invoices/${row.id}`)}
                emptyTitle="No invoices issued yet"
                emptyDescription="Generate verified-work invoices from the Invoices module."
                columns={[
                  { key: 'invoiceNumber', label: 'Invoice #' },
                  { key: 'farmerNameSnapshot', label: 'Farmer' },
                  { key: 'totalAmount', label: 'Total', align: 'right', render: (r) => formatINR(r.totalAmount) },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
