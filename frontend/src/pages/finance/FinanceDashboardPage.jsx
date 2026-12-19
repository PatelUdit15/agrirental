import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  Wallet,
  AlertTriangle,
  FileText,
  Receipt,
  Users,
  Landmark,
  BadgePercent,
  RefreshCw,
} from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import {
  PageHeader,
  StatCard,
  Button,
  DataTable,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR } from '../../utils/format.js';

export default function FinanceDashboardPage() {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ['accountant-dashboard'],
    queryFn: () => unwrap(api.get('/dashboard/accountant')),
  });

  const m = query.data?.metrics || {};

  return (
    <div>
      <PageHeader
        title="Accountant Dashboard"
        subtitle="Dedicated financial operations hub — billing, collections, deposits, payroll, EMIs, subsidies, and reconciliation"
        actions={
          <>
            <Button variant="outline" icon={FileText} onClick={() => navigate('/finance/invoices')}>
              Generate Invoice
            </Button>
            <Button icon={Wallet} onClick={() => navigate('/finance/payments')}>
              Record Payment
            </Button>
          </>
        }
      />

      {/* Quick Actions */}
      <div className="mb-5 flex flex-wrap gap-2 no-print">
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/khata')}>Digital Khata</Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/expenses')}>Record Expense</Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/deposits')}>Deposit Settlement</Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/refunds')}>Confirm Refunds</Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/payroll')}>Process Payroll</Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/emi')}>EMI Schedule</Button>
        <Button variant="secondary" size="sm" onClick={() => navigate('/finance/subsidies')}>Subsidy Claims</Button>
        <Button variant="outline" size="sm" icon={RefreshCw} onClick={() => navigate('/finance/reconciliation')}>Reconciliation</Button>
        <Button variant="outline" size="sm" onClick={() => navigate('/finance/reports')}>Export Reports</Button>
      </div>

      {query.isLoading && <LoadingSkeleton rows={4} variant="cards" />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {query.data && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard title="Total Earned Revenue" value={formatINR(m.totalEarnedRevenue)} icon={IndianRupee} />
            <StatCard title="Total Confirmed Collections" value={formatINR(m.totalCollectedPayments)} icon={Wallet} tone="success" />
            <StatCard title="Outstanding Receivables" value={formatINR(m.outstandingReceivables)} subtitle={`Overdue: ${formatINR(m.overduePayments)}`} icon={AlertTriangle} tone={m.overduePayments > 0 ? 'danger' : 'warning'} />
            <StatCard title="Invoice Counts" value={`${m.unpaidInvoicesCount} / ${m.partiallyPaidInvoicesCount} / ${m.paidInvoicesCount}`} subtitle="Unpaid / Partial / Paid" icon={FileText} tone="info" />
            <StatCard title="Today's Cash Collections" value={formatINR(m.todayCashCollections)} icon={Wallet} tone="success" />
            <StatCard title="Today's UPI Collections" value={formatINR(m.todayUpiCollections)} subtitle={`Bank: ${formatINR(m.todayBankCollections)}`} icon={Wallet} tone="success" />
            <StatCard title="Pending Expense Approvals" value={String(m.pendingExpenseApprovals || 0)} icon={Receipt} tone={m.pendingExpenseApprovals > 0 ? 'warning' : 'default'} />
            <StatCard title="Pending Deposit Refunds" value={formatINR(m.pendingDepositRefunds)} subtitle={`${m.pendingDepositRefundsCount || 0} pending · Held ${formatINR(m.depositsHeld)}`} icon={AlertTriangle} tone={m.pendingDepositRefunds > 0 ? 'warning' : 'info'} />
            <StatCard title="Approved/Paid Payroll" value={formatINR(m.approvedPayrollExpenses)} icon={Users} tone="info" />
            <StatCard title="Upcoming / Overdue EMIs" value={`${m.upcomingEmiCount} / ${m.overdueEmiCount}`} icon={Landmark} tone={m.overdueEmiCount > 0 ? 'danger' : 'info'} />
            <StatCard title="Pending Subsidy Claims" value={formatINR(m.pendingSubsidyClaims)} subtitle={`Received: ${formatINR(m.receivedSubsidyTotal)}`} icon={BadgePercent} tone="warning" />
            <StatCard title="Season Operating Expenses" value={formatINR(m.seasonOperatingExpenses)} icon={Receipt} tone="warning" />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Upcoming Loan EMIs (Next 30 Days)</h2>
              <Button variant="ghost" size="sm" onClick={() => navigate('/finance/emi')}>View All EMIs</Button>
            </div>
            <DataTable
              data={query.data.upcomingEmis || []}
              emptyTitle="No upcoming EMIs due in the next 30 days"
              columns={[
                { key: 'loanNumber', label: 'Loan #' },
                { key: 'equipmentName', label: 'Equipment' },
                { key: 'lenderName', label: 'Lender' },
                { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                { key: 'totalEmi', label: 'Total EMI', align: 'right', render: (r) => formatINR(r.totalEmi) },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
