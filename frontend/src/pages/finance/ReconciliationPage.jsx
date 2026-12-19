import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import { PageHeader, StatCard, DataTable, Button, StatusBadge, LoadingSkeleton, ErrorState } from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, formatINRPrecise, humanizeEnum } from '../../utils/format.js';

export default function ReconciliationPage() {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const canRetryEvents = hasPermission(user, ['finance:expenses:write']);

  const query = useQuery({
    queryKey: ['reconciliation'],
    queryFn: () => unwrap(api.get('/finance/reconciliation')),
  });

  const retryEventMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/integrations/events/${id}/retry`)),
    onSuccess: (ev) => {
      toast.success(`Event ${ev.eventId} retry status: ${ev.status}`);
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const s = query.data?.summary || {};
  const ch = query.data?.checks || {};

  return (
    <div>
      <PageHeader
        title="Financial Reconciliation"
        subtitle="12-point cross-module integrity checks across Udit, Ritesh, Rohit, and Daksh authoritative records"
        actions={
          <Button variant="outline" icon={RefreshCw} onClick={() => query.refetch()}>
            Refresh Checks
          </Button>
        }
      />

      {query.isLoading && <LoadingSkeleton rows={4} variant="cards" />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {query.data && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            <StatCard title="Verified Unbilled Jobs" value={String(s.verifiedJobsWithoutInvoicesCount ?? 0)} tone={s.verifiedJobsWithoutInvoicesCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Dup Invoice Sources" value={String(s.duplicateInvoiceSourcesCount ?? 0)} tone={s.duplicateInvoiceSourcesCount > 0 ? 'danger' : 'success'} icon={s.duplicateInvoiceSourcesCount > 0 ? AlertTriangle : CheckCircle2} />
            <StatCard title="Unallocated Payments" value={formatINR(s.unallocatedPaymentsAmount)} subtitle={`${s.unallocatedPaymentsCount ?? 0} receipts`} tone={s.unallocatedPaymentsCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Pending Payments" value={String(s.pendingPaymentsCount ?? 0)} tone={s.pendingPaymentsCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Unsettled Tool Deposits" value={String(s.outstandingDepositSettlementsCount ?? 0)} tone={s.outstandingDepositSettlementsCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Pending Refunds" value={formatINR(s.pendingRefundsAmount)} subtitle={`${s.pendingRefundsCount ?? 0} payouts`} tone={s.pendingRefundsCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Unposted Fuel Logs" value={String(s.fuelWithoutExpensesCount ?? 0)} tone={s.fuelWithoutExpensesCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Unposted Maintenance" value={String(s.maintenanceWithoutExpensesCount ?? 0)} tone={s.maintenanceWithoutExpensesCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Hours Not In Payroll" value={String(s.hoursNotInPayrollCount ?? 0)} tone={s.hoursNotInPayrollCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Overdue EMIs" value={String(s.overdueEmisCount ?? 0)} tone={s.overdueEmisCount > 0 ? 'danger' : 'success'} />
            <StatCard title="Subsidies Awaiting" value={String(s.approvedSubsidiesAwaitingCount ?? 0)} tone={s.approvedSubsidiesAwaitingCount > 0 ? 'warning' : 'success'} />
            <StatCard title="Failed Events" value={String(s.failedEventsCount ?? 0)} tone={s.failedEventsCount > 0 ? 'danger' : 'success'} />
          </div>

          <div>
            <h2 className="mb-2 text-[15px] font-semibold text-ink">Failed Integration Events (Retryable)</h2>
            <DataTable
              data={ch.failedEvents || []}
              emptyTitle="No failed integration events"
              columns={[
                { key: 'eventId', label: 'Event ID' },
                { key: 'eventType', label: 'Type' },
                { key: 'sourceModule', label: 'Source' },
                { key: 'errorMessage', label: 'Error' },
                { key: 'retryCount', label: 'Retries', align: 'right' },
                ...(canRetryEvents
                  ? [
                      {
                        key: 'action',
                        label: '',
                        align: 'right',
                        render: (r) => (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={retryEventMut.isPending && retryEventMut.variables === r.id}
                            onClick={() => retryEventMut.mutate(r.id)}
                          >
                            Retry
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Verified Jobs Without Invoices ({s.verifiedJobsWithoutInvoicesCount ?? 0})</h2>
              <DataTable
                rowKey="jobId"
                data={ch.verifiedJobsWithoutInvoices || []}
                emptyTitle="All verified jobs are invoiced"
                columns={[
                  { key: 'jobNumber', label: 'Job #' },
                  { key: 'farmerNameSnapshot', label: 'Farmer' },
                  { key: 'rentalServiceName', label: 'Service' },
                  { key: 'billingUnit', label: 'Unit' },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Duplicate Invoice Sources ({s.duplicateInvoiceSourcesCount ?? 0})</h2>
              <DataTable
                rowKey="sourceId"
                data={ch.duplicateInvoiceSources || []}
                emptyTitle="No duplicate invoice source references"
                columns={[
                  { key: 'sourceId', label: 'Source ID' },
                  { key: 'count', label: 'Active Billed Count', align: 'right' },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Unallocated Payments ({s.unallocatedPaymentsCount ?? 0})</h2>
              <DataTable
                data={ch.unallocatedPayments || []}
                emptyTitle="All confirmed payments are fully allocated"
                columns={[
                  { key: 'paymentNumber', label: 'Receipt #' },
                  { key: 'farmerNameSnapshot', label: 'Farmer' },
                  { key: 'method', label: 'Method', render: (r) => <StatusBadge status={r.method} /> },
                  { key: 'unallocatedAmount', label: 'Unallocated', align: 'right', render: (r) => formatINRPrecise(r.unallocatedAmount) },
                  { key: 'collectedAt', label: 'Date', render: (r) => formatDateIST(r.collectedAt) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Pending Payments ({s.pendingPaymentsCount ?? 0})</h2>
              <DataTable
                data={ch.pendingPayments || []}
                emptyTitle="No pending payments awaiting confirmation"
                columns={[
                  { key: 'paymentNumber', label: 'Receipt #' },
                  { key: 'farmerNameSnapshot', label: 'Farmer' },
                  { key: 'method', label: 'Method', render: (r) => <StatusBadge status={r.method} /> },
                  { key: 'amount', label: 'Amount', align: 'right', render: (r) => formatINRPrecise(r.amount) },
                  { key: 'expectedMandiDate', label: 'Mandi Date', render: (r) => formatDateIST(r.expectedMandiDate) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Outstanding Deposit Settlements ({s.outstandingDepositSettlementsCount ?? 0})</h2>
              <DataTable
                data={ch.outstandingDepositSettlements || []}
                emptyTitle="All tool rentals have deposit settlements"
                columns={[
                  { key: 'rentalCode', label: 'Rental #' },
                  { key: 'farmerNameSnapshot', label: 'Farmer' },
                  { key: 'equipmentCode', label: 'Tool', render: (r) => r.equipmentCode || r.equipmentName || '—' },
                  { key: 'deposit', label: 'Deposit', align: 'right', render: (r) => formatINR(r.depositAmountCollected ?? r.securityDepositAmount) },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Approved Refunds Pending Payout ({s.pendingRefundsCount ?? 0})</h2>
              <DataTable
                data={ch.approvedRefundsPendingPayout || []}
                emptyTitle="No deposit refunds awaiting payout"
                columns={[
                  { key: 'settlementNumber', label: 'Settlement #' },
                  { key: 'toolRentalCode', label: 'Rental #', render: (r) => r.toolRentalCode || r.toolRentalId },
                  { key: 'farmerNameSnapshot', label: 'Farmer' },
                  { key: 'depositRefundDue', label: 'Refund Due', align: 'right', render: (r) => formatINRPrecise(r.depositRefundDue) },
                  { key: 'settledAt', label: 'Settled', render: (r) => formatDateIST(r.settledAt) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Approved Fuel Logs Without Expenses ({s.fuelWithoutExpensesCount ?? 0})</h2>
              <DataTable
                data={ch.fuelWithoutExpenses || []}
                emptyTitle="All fuel logs are posted"
                columns={[
                  { key: 'fuelLogCode', label: 'Fuel Log #' },
                  { key: 'equipmentCode', label: 'Equipment', render: (r) => r.equipmentCode || '—' },
                  { key: 'totalCost', label: 'Amount', align: 'right', render: (r) => formatINR(r.totalCost) },
                  { key: 'filledAt', label: 'Date', render: (r) => formatDateIST(r.filledAt) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Maintenance Records Without Expenses ({s.maintenanceWithoutExpensesCount ?? 0})</h2>
              <DataTable
                data={ch.maintenanceWithoutExpenses || []}
                emptyTitle="All paid maintenance records are posted"
                columns={[
                  { key: 'maintenanceCode', label: 'Maint #' },
                  { key: 'equipmentCode', label: 'Equipment', render: (r) => r.equipmentCode || '—' },
                  { key: 'maintenanceType', label: 'Type', render: (r) => humanizeEnum(r.maintenanceType) },
                  { key: 'totalCost', label: 'Cost', align: 'right', render: (r) => formatINR(r.totalCost) },
                  { key: 'date', label: 'Date', render: (r) => formatDateIST(r.completedAt || r.scheduledStart) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Approved Hours Not In Payroll ({s.hoursNotInPayrollCount ?? 0})</h2>
              <DataTable
                data={ch.hoursNotInPayroll || []}
                emptyTitle="All approved hours are included in payroll"
                columns={[
                  { key: 'jobNumber', label: 'Job #', render: (r) => r.jobNumber || r.jobId || '—' },
                  { key: 'operatorNameSnapshot', label: 'Operator', render: (r) => r.operatorNameSnapshot || r.operatorId || '—' },
                  { key: 'approvedPayableHours', label: 'Payable Hrs', align: 'right', render: (r) => Number(r.approvedPayableHours ?? 0).toFixed(2) },
                  { key: 'approvedAt', label: 'Approved', render: (r) => formatDateIST(r.approvedAt) },
                ]}
              />
            </div>

            <div>
              <h2 className="mb-2 text-[15px] font-semibold text-ink">Overdue EMIs ({s.overdueEmisCount ?? 0})</h2>
              <DataTable
                data={ch.overdueEmis || []}
                emptyTitle="No overdue loan EMIs"
                columns={[
                  { key: 'loanNumber', label: 'Loan #', render: (r) => r.loan?.loanNumber || '—' },
                  { key: 'equipment', label: 'Equipment', render: (r) => r.loan?.equipmentNameSnapshot || '—' },
                  { key: 'installmentNumber', label: '#', align: 'center' },
                  { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                  { key: 'totalEmi', label: 'EMI', align: 'right', render: (r) => formatINRPrecise(r.totalEmi) },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            </div>
          </div>

          <div>
            <h2 className="mb-2 text-[15px] font-semibold text-ink">Pending Subsidy Claims Awaiting Receipt ({s.approvedSubsidiesAwaitingCount ?? 0})</h2>
            <DataTable
              data={ch.approvedSubsidiesAwaiting || []}
              emptyTitle="No approved subsidies awaiting cash receipt"
              columns={[
                { key: 'claimNumber', label: 'Claim #' },
                { key: 'equipmentNameSnapshot', label: 'Equipment' },
                { key: 'approvedAmount', label: 'Approved', align: 'right', render: (r) => formatINR(r.approvedAmount) },
                { key: 'receivedAmount', label: 'Received', align: 'right', render: (r) => formatINR(r.receivedAmount) },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
