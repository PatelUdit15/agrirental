import React, { useEffect, useState } from 'react';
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
  Package,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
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
  FilterBar,
  Input,
  Select,
  StatCard,
  ChartCard,
  DataTable,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
  Button,
} from '../../components/shared/index.js';
import { formatINR, formatDateIST, extractErrorMessage, todayIstIso } from '../../utils/format.js';

const PIE_COLORS = ['#287A50', '#173F35', '#D97706', '#2563EB', '#DC2626', '#64748B'];

function IntegrationChip({ label, status }) {
  if (status?.connected) {
    return <StatusBadge status="LIVE" label={`${label}: Connected`} tone="success" />;
  }
  if (status?.partial) {
    return <StatusBadge status="PARTIAL" label={`${label}: Partial`} tone="warning" />;
  }
  return <StatusBadge status="PENDING" label={`${label}: Awaiting DB`} tone="warning" />;
}

function EmptyChart({ text = 'No data for the selected filters yet.' }) {
  return <p className="py-12 text-center text-[13px] text-muted">{text}</p>;
}

export default function AdminDashboardPage({ endpoint = '/dashboard/owner', title = 'Owner Dashboard', subtitle }) {
  const navigate = useNavigate();
  const [dateFilter, setDateFilter] = useState({
    period: 'season',
    startDate: todayIstIso(),
    endDate: todayIstIso(),
  });
  const [extraFilters, setExtraFilters] = useState({
    village: '',
    equipmentCode: '',
    serviceCode: '',
    paymentMethod: '',
  });
  const [debouncedTextFilters, setDebouncedTextFilters] = useState({
    village: '',
    equipmentCode: '',
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTextFilters({
        village: extraFilters.village.trim(),
        equipmentCode: extraFilters.equipmentCode.trim(),
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [extraFilters.village, extraFilters.equipmentCode]);

  const activeFilters = {
    village: debouncedTextFilters.village,
    equipmentCode: debouncedTextFilters.equipmentCode,
    serviceCode: extraFilters.serviceCode,
    paymentMethod: extraFilters.paymentMethod,
  };

  const query = useQuery({
    queryKey: ['dashboard', endpoint, dateFilter, activeFilters],
    queryFn: () => {
      const params = { period: dateFilter.period };
      if (dateFilter.period === 'custom' && dateFilter.startDate && dateFilter.endDate) {
        params.startDate = dateFilter.startDate;
        params.endDate = dateFilter.endDate;
      }
      if (activeFilters.village) params.village = activeFilters.village;
      if (activeFilters.equipmentCode) params.equipmentCode = activeFilters.equipmentCode;
      if (activeFilters.serviceCode) params.serviceCode = activeFilters.serviceCode;
      if (activeFilters.paymentMethod) params.paymentMethod = activeFilters.paymentMethod;
      return unwrap(api.get(endpoint, { params }));
    },
    enabled: dateFilter.period !== 'custom' || Boolean(dateFilter.startDate && dateFilter.endDate),
  });

  const data = query.data;
  const pm = data?.periodMetrics || {};
  const ls = data?.liveSnapshots || {};
  const ch = data?.charts || {};
  const integration = data?.integrationStatus || {};
  const showVal = (v) => (v === null || v === undefined ? 'Awaiting DB' : String(v));

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={
          subtitle ||
          (data?.filter
            ? `Period window: ${data.filter.label} (${data.filter.startDateIst} to ${data.filter.endDateIst}, Asia/Kolkata)`
            : 'Centralized business intelligence for Dharti Agri Rentals')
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

      {/* Global Dimension Filters */}
      <FilterBar>
        <div className="w-40">
          <Input
            placeholder="Village filter"
            value={extraFilters.village}
            onChange={(e) => setExtraFilters({ ...extraFilters, village: e.target.value })}
          />
        </div>
        <div className="w-40">
          <Input
            placeholder="Equipment code"
            value={extraFilters.equipmentCode}
            onChange={(e) => setExtraFilters({ ...extraFilters, equipmentCode: e.target.value })}
          />
        </div>
        <div className="w-48">
          <Select
            placeholder="All Services"
            value={extraFilters.serviceCode}
            onChange={(e) => setExtraFilters({ ...extraFilters, serviceCode: e.target.value })}
            options={[
              { value: 'TRACTOR_ROTAVATOR', label: 'Tractor + Rotavator' },
              { value: 'SEED_DRILL', label: 'Seed Drill' },
              { value: 'COMBINE_HARVESTER', label: 'Combine Harvester' },
              { value: 'STRAW_REAPER', label: 'Straw Reaper' },
              { value: 'SMALL_TOOLS', label: 'Small Tools' },
            ]}
          />
        </div>
        <div className="w-44">
          <Select
            placeholder="All Payment Methods"
            value={extraFilters.paymentMethod}
            onChange={(e) => setExtraFilters({ ...extraFilters, paymentMethod: e.target.value })}
            options={['CASH', 'UPI', 'BANK_TRANSFER', 'CREDIT_HARVEST'].map((m) => ({
              value: m,
              label: m.replace(/_/g, ' '),
            }))}
          />
        </div>
        {(extraFilters.village || extraFilters.equipmentCode || extraFilters.serviceCode || extraFilters.paymentMethod) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExtraFilters({ village: '', equipmentCode: '', serviceCode: '', paymentMethod: '' })}
          >
            Clear Filters
          </Button>
        )}
      </FilterBar>

      {/* Live DB Integration Banner */}
      {data && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-card border border-border bg-card px-4 py-3">
          <span className="mr-1 text-[12px] font-semibold uppercase tracking-wide text-muted">Live DB Feeds:</span>
          <StatusBadge status="LIVE" label="Daksh (Admin/Finance): Connected" tone="success" />
          <IntegrationChip label="Udit (Booking/Fleet)" status={integration.udit_booking_fleet} />
          <IntegrationChip label="Ritesh (Operator)" status={integration.ritesh_operator} />
          <IntegrationChip label="Rohit (Inventory/Maint)" status={integration.rohit_assets_maintenance} />
        </div>
      )}

      {query.isLoading && <LoadingSkeleton rows={4} variant="cards" />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {data && (
        <div className="space-y-6">
          {/* 1. PERIOD FINANCIAL KPIs */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Financial Performance</h2>
                <StatusBadge status="ISSUED" label={data.filter.label} tone="info" />
              </div>
              <p className="text-[12px] text-muted">Strictly scoped to {data.filter.startDateIst} → {data.filter.endDateIst}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard title="Total Earned Revenue" value={formatINR(pm.earnedRevenue)} subtitle={`${pm.invoiceCount || 0} invoices`} icon={IndianRupee} />
              <StatCard title="Payment Collections" value={formatINR(pm.totalCollections)} subtitle={`Cash ${formatINR(pm.cashCollections)} · UPI ${formatINR(pm.upiCollections)}`} icon={Wallet} tone="success" />
              <StatCard title="Operating Expenses" value={formatINR(pm.operatingExpenses)} subtitle={`Fuel ${formatINR(pm.fuelExpenses)} · CAPEX ${formatINR(pm.capitalExpenses)}`} icon={Receipt} tone="warning" />
              <StatCard title="Operating Surplus" value={formatINR(pm.operatingSurplus)} subtitle="Earned − operating expenses" icon={TrendingUp} tone={pm.operatingSurplus >= 0 ? 'success' : 'danger'} />
              <StatCard title="Avg Equipment Utilization" value={pm.equipmentUtilizationPercent !== null ? `${pm.equipmentUtilizationPercent}%` : 'Awaiting'} subtitle={`${pm.billedHours || 0} billed hrs`} icon={Tractor} tone="info" />
            </div>
          </section>

          {/* 2. LIVE FINANCIAL & DEPOSIT SNAPSHOT */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Current Financial Position</h2>
                <StatusBadge status="ACTIVE" label="LIVE SNAPSHOT" tone="success" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard title="Outstanding Receivables" value={formatINR(ls.outstandingReceivables)} subtitle={`Overdue: ${formatINR(ls.overdueReceivables)}`} icon={Wallet} tone={ls.overdueReceivables > 0 ? 'danger' : 'default'} />
              <StatCard title="Refundable Deposits Held" value={formatINR(ls.refundableDepositsHeld)} subtitle="Liability (not revenue)" icon={BadgePercent} tone="info" />
              <StatCard title="Pending Deposit Refunds" value={formatINR(ls.pendingDepositRefunds)} subtitle="Awaiting payout confirmation" icon={AlertTriangle} tone={ls.pendingDepositRefunds > 0 ? 'warning' : 'default'} />
              <StatCard title="Upcoming EMI / Overdue" value={String(ls.upcomingEmis?.length || 0)} subtitle={`${ls.overdueEmiCount || 0} overdue · Principal ${formatINR(ls.outstandingLoanPrincipal)}`} icon={Landmark} tone={ls.overdueEmiCount > 0 ? 'danger' : 'info'} />
              <StatCard title="Pending Subsidy Claims" value={formatINR(ls.subsidyStatus?.pendingTotal || 0)} subtitle={`Received ${formatINR(ls.subsidyStatus?.receivedTotal || 0)}`} icon={BadgePercent} tone="warning" />
            </div>
          </section>

          {/* 3. LIVE OPERATIONAL KPIs (Udit / Ritesh / Rohit) */}
          <section>
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-[15px] font-semibold text-ink">Operational Status (Udit · Ritesh · Rohit)</h2>
              <StatusBadge status="ACTIVE" label="LIVE DB" tone="success" />
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <StatCard title="Farmers / Villages" value={`${showVal(ls.totalFarmers)} / ${showVal(ls.totalVillages)}`} subtitle={`Groups: ${showVal(ls.totalFarmerGroups)}`} icon={Users} />
              <StatCard title="Inquiries (Pending)" value={`${showVal(ls.totalInquiries)} (${showVal(ls.pendingInquiries)})`} subtitle={`Confirmed: ${showVal(ls.confirmedBookings)}`} icon={CalendarClock} tone="info" />
              <StatCard title="Active / Waitlisted Bookings" value={`${showVal(ls.activeBookings)} / ${showVal(ls.waitlistedBookings)}`} subtitle={`Done: ${showVal(ls.completedBookings)} · Cancel: ${showVal(ls.cancelledBookings)}`} icon={CalendarClock} tone="info" />
              <StatCard title="Available / In Use Fleet" value={`${showVal(ls.availableEquipment)} / ${showVal(ls.equipmentInUse)}`} subtitle={`Reserved: ${showVal(ls.reservedEquipment)} · Idle: ${showVal(ls.idleEquipment)}`} icon={Tractor} tone="success" />
              <StatCard title="Maint. / Broken Fleet" value={`${showVal(ls.equipmentUnderMaintenance)} / ${showVal(ls.brokenEquipment)}`} subtitle={`Overdue maint: ${showVal(ls.overdueMaintenance)}`} icon={Wrench} tone={ls.brokenEquipment > 0 || ls.overdueMaintenance > 0 ? 'danger' : 'warning'} />
              <StatCard title="Operators (Avail / Unavail)" value={`${showVal(ls.availableOperators)} / ${showVal(ls.unavailableOperators)}`} subtitle={`Active: ${showVal(ls.activeFieldJobs)} · Int: ${showVal(ls.interruptedJobs)}`} icon={CheckCircle2} tone="success" />
              <StatCard title="Active / Overdue Tools" value={`${showVal(ls.activeToolRentals)} / ${showVal(ls.overdueToolRentals)}`} icon={Package} tone={ls.overdueToolRentals > 0 ? 'warning' : 'default'} />
              <StatCard title="Low Spare Parts" value={showVal(ls.criticalSparePartsAlerts)} subtitle={`Total fleet: ${showVal(ls.totalEquipment)}`} icon={AlertTriangle} tone={ls.criticalSparePartsAlerts > 0 ? 'danger' : 'success'} />
            </div>
          </section>

          {/* 4. ALL 10 CHARTS (Recharts) */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="1. Revenue vs Operating Expenses" subtitle="Selected period comparison (CAPEX excluded)">
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={ch.revenueVsOperatingExpenses || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                    <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 12 }} />
                    <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                    <Tooltip formatter={(v) => formatINR(v)} />
                    <Legend />
                    <Bar dataKey="earnedRevenue" name="Earned Revenue" fill="#287A50" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="operatingExpenses" name="Operating Expenses" fill="#D97706" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="operatingSurplus" name="Operating Surplus" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <ChartCard title="2. Seasonal Business Performance" subtitle="Last 6 months earned revenue vs operating expenses">
              {(ch.seasonalPerformance || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch.seasonalPerformance}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="month" tick={{ fill: '#64748B', fontSize: 12 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Legend />
                      <Bar dataKey="revenue" name="Revenue" fill="#287A50" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="operatingExpenses" name="Operating Cost" fill="#DC2626" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="3. Revenue Trend" subtitle="Daily invoiced revenue (IST)">
              {(ch.revenueTrend || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ch.revenueTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 11 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Line type="monotone" dataKey="amount" name="Revenue" stroke="#287A50" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="4. Payment Collection Trend" subtitle="Confirmed Cash / UPI / Bank receipts (IST)">
              {(ch.paymentCollectionTrend || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ch.paymentCollectionTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 11 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Line type="monotone" dataKey="amount" name="Collections" stroke="#16A34A" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="5. Machine-Wise Revenue vs Operating Cost" subtitle={`Policy: ${data.allocationPolicy?.primarySharePercent}% primary / ${data.allocationPolicy?.attachmentSharePercent}% attachment`}>
              {(ch.machinePerformance || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch.machinePerformance}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="equipmentKey" tick={{ fill: '#64748B', fontSize: 11 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Legend />
                      <Bar dataKey="revenue" name="Allocated Revenue" fill="#287A50" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="runningCost" name="Running Cost" fill="#D97706" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="6. Equipment Utilization (%)" subtitle={`Based on ${data.utilizationPolicy?.standardDailyAvailableHours ?? 8} hrs/day scheduled baseline`}>
              {(ch.equipmentUtilization || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch.equipmentUtilization}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="equipmentCode" tick={{ fill: '#64748B', fontSize: 10 }} />
                      <YAxis domain={[0, 100]} tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => `${v}%`} />
                      <Bar dataKey="utilizationPercent" name="Utilization %" fill="#2563EB" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="7. Village-Wise Outstanding Dues" subtitle="Live open receivable balances">
              {(ch.receivablesByVillage || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch.receivablesByVillage} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis type="number" tick={{ fill: '#64748B', fontSize: 12 }} />
                      <YAxis type="category" dataKey="villageName" width={110} tick={{ fill: '#172B22', fontSize: 11 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Bar dataKey="amount" name="Outstanding" fill="#173F35" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="8. Service-Wise Revenue" subtitle="Breakdown across rental service types">
              {(ch.serviceWiseRevenue || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={ch.serviceWiseRevenue} dataKey="revenue" nameKey="serviceName" outerRadius={90} label>
                        {ch.serviceWiseRevenue.map((_e, i) => (
                          <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="9. Fuel Expense Trend" subtitle="Daily diesel expense (IST)">
              {(ch.fuelExpenseTrend || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ch.fuelExpenseTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 11 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Line type="monotone" dataKey="amount" name="Fuel Cost" stroke="#D97706" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="10. Operating Expense Breakdown" subtitle="By category (CAPEX excluded)">
              {(ch.expenseBreakdown || []).length === 0 ? <EmptyChart /> : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch.expenseBreakdown}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                      <XAxis dataKey="category" tick={{ fill: '#64748B', fontSize: 10 }} />
                      <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip formatter={(v) => formatINR(v)} />
                      <Bar dataKey="amount" name="Amount" fill="#DC2626" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>
          </div>

          {/* 5. UPCOMING EMIs & RECENT INVOICES */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-ink">Upcoming EMI Payments (Next 30 Days)</h3>
                <Button variant="ghost" size="sm" onClick={() => navigate('/finance/loans')}>View Loans</Button>
              </div>
              <DataTable
                data={ls.upcomingEmis || []}
                emptyTitle="No EMIs due in the next 30 days"
                columns={[
                  { key: 'loanNumber', label: 'Loan #' },
                  { key: 'equipmentName', label: 'Equipment' },
                  { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                  { key: 'totalEmi', label: 'EMI', align: 'right', render: (r) => formatINR(r.totalEmi) },
                ]}
              />
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-ink">Recent Invoices</h3>
                <Button variant="ghost" size="sm" onClick={() => navigate('/finance/invoices')}>View All</Button>
              </div>
              <DataTable
                data={data.recentInvoices || []}
                onRowClick={(row) => navigate(`/finance/invoices/${row.id}`)}
                emptyTitle="No invoices issued yet"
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
