import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  Wallet,
  TrendingUp,
  Fuel,
  Users,
  Landmark,
  BadgePercent,
  Tractor,
} from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import {
  PageHeader,
  DateRangePicker,
  StatCard,
  DataTable,
  LoadingSkeleton,
  ErrorState,
  Button,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, todayIstIso } from '../../utils/format.js';

export default function AnalyticsPage() {
  const navigate = useNavigate();
  const [dateFilter, setDateFilter] = useState({
    period: 'season',
    startDate: todayIstIso(),
    endDate: todayIstIso(),
  });

  const params = { period: dateFilter.period };
  if (dateFilter.period === 'custom') {
    params.startDate = dateFilter.startDate;
    params.endDate = dateFilter.endDate;
  }

  const query = useQuery({
    queryKey: ['owner-summary', params],
    queryFn: () => unwrap(api.get('/dashboard/owner-summary', { params })),
    enabled: dateFilter.period !== 'custom' || Boolean(dateFilter.startDate && dateFilter.endDate),
  });

  const q = query.data?.questions;

  return (
    <div>
      <PageHeader
        title="Owner Business Summary & Analytics"
        subtitle="Answers all 14 core business performance questions directly from live PostgreSQL records"
        actions={
          <>
            <DateRangePicker
              period={dateFilter.period}
              startDate={dateFilter.startDate}
              endDate={dateFilter.endDate}
              onChange={setDateFilter}
            />
            <Button variant="outline" onClick={() => navigate('/admin/seasonal-reports')}>
              Soybean vs Wheat
            </Button>
          </>
        }
      />

      {query.isLoading && <LoadingSkeleton rows={6} variant="cards" />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {q && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard title="1. Earned Revenue" value={formatINR(q.earnedRevenue)} icon={IndianRupee} />
            <StatCard title="2. Money Actually Collected" value={formatINR(q.collectedPayments)} icon={Wallet} tone="success" />
            <StatCard title="3. Outstanding Receivables" value={formatINR(q.outstandingReceivables)} icon={Wallet} tone="danger" />
            <StatCard title="8. Diesel Expense Recorded" value={formatINR(q.dieselExpense)} icon={Fuel} tone="warning" />
            <StatCard title="9. Pending Operator Payroll" value={formatINR(q.pendingPayrollPayable)} icon={Users} tone="warning" />
            <StatCard title="11. Expected Subsidy (Pipeline)" value={formatINR(q.expectedSubsidy)} subtitle="Not cash received" icon={BadgePercent} tone="info" />
            <StatCard title="12. Actual Subsidy Received" value={formatINR(q.receivedSubsidy)} icon={BadgePercent} tone="success" />
            <StatCard title="13. Refundable Deposits Held" value={formatINR(q.refundableDepositsHeld)} subtitle="Liability (not revenue)" icon={Landmark} tone="info" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink">4. Villages with Highest Dues</h2>
                <Button variant="ghost" size="sm" onClick={() => navigate('/finance/receivables')}>Drill Down</Button>
              </div>
              <DataTable
                rowKey="villageName"
                data={q.highestDueVillages || []}
                emptyTitle="No village dues pending"
                columns={[
                  { key: 'villageName', label: 'Village' },
                  { key: 'amount', label: 'Outstanding', align: 'right', render: (r) => formatINR(r.amount) },
                ]}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink">5. Top Operating Contribution Machines</h2>
                <Button variant="ghost" size="sm" onClick={() => navigate('/admin/equipment-performance')}>All Machines</Button>
              </div>
              <DataTable
                rowKey="equipmentCode"
                data={q.topContributionMachines || []}
                emptyTitle="No billed machine activity yet"
                columns={[
                  { key: 'equipmentCode', label: 'Code' },
                  { key: 'allocatedRevenue', label: 'Revenue', align: 'right', render: (r) => formatINR(r.allocatedRevenue) },
                  { key: 'operatingContribution', label: 'Contribution', align: 'right', render: (r) => formatINR(r.operatingContribution) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink">
                <Tractor className="h-4 w-4 text-primary" />
                6. Idle Machines ({q.idleMachinesCount})
              </h2>
              <DataTable
                rowKey="equipmentCode"
                data={q.idleMachines || []}
                emptyTitle="All machines are active!"
                columns={[
                  { key: 'equipmentCode', label: 'Code' },
                  { key: 'name', label: 'Machine' },
                  { key: 'category', label: 'Category' },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink">
                <TrendingUp className="h-4 w-4 text-warning" />
                7. High Maintenance / Repair Cost Machines
              </h2>
              <DataTable
                rowKey="equipmentCode"
                data={q.highMaintenanceMachines || []}
                emptyTitle="No maintenance costs logged yet"
                columns={[
                  { key: 'equipmentCode', label: 'Code' },
                  { key: 'maintenanceExpenses', label: 'Maint/Spares', align: 'right', render: (r) => formatINR(r.maintenanceExpenses) },
                  { key: 'repairExpenses', label: 'Repairs', align: 'right', render: (r) => formatINR(r.repairExpenses) },
                ]}
              />
            </div>
          </div>

          <div>
            <h2 className="mb-2 text-[15px] font-semibold text-ink">10. Upcoming Loan EMIs</h2>
            <DataTable
              data={q.upcomingEmis || []}
              emptyTitle="No upcoming EMIs in next 30 days"
              columns={[
                { key: 'loanNumber', label: 'Loan #' },
                { key: 'equipmentName', label: 'Equipment' },
                { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                { key: 'totalEmi', label: 'EMI', align: 'right', render: (r) => formatINR(r.totalEmi) },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
