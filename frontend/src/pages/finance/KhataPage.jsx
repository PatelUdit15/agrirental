import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { MessageCircle, BookOpen, Wallet, AlertTriangle, IndianRupee, Printer, Send } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  StatCard,
  FilterBar,
  SearchInput,
  DataTable,
  Drawer,
  Button,
  StatusBadge,
  ErrorState,
  LoadingSkeleton,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, formatINRPrecise } from '../../utils/format.js';

export default function KhataPage() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const canSendReminders = hasPermission(user, ['notifications:send']);
  const [search, setSearch] = useState('');
  const [onlyOutstanding, setOnlyOutstanding] = useState(false);
  const [selectedFarmerId, setSelectedFarmerId] = useState(null);

  const query = useQuery({
    queryKey: ['khata', search, onlyOutstanding],
    queryFn: () =>
      unwrap(
        api.get('/finance/khata', {
          params: { search: search || undefined, onlyOutstanding: onlyOutstanding ? 'true' : undefined },
        })
      ),
  });

  const ledgerQuery = useQuery({
    queryKey: ['khata-ledger', selectedFarmerId],
    queryFn: () => unwrap(api.get(`/finance/khata/${encodeURIComponent(selectedFarmerId)}`)),
    enabled: Boolean(selectedFarmerId),
  });

  const remindMut = useMutation({
    mutationFn: (farmerId) =>
      unwrap(api.post(`/finance/khata/${encodeURIComponent(farmerId)}/remind`, { channel: 'WHATSAPP', language: 'hi' })),
    onSuccess: (ntf) => {
      toast.success(`Hindi reminder created (${ntf.status} adapter): ${ntf.code}`);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const scheduledMut = useMutation({
    mutationFn: () => unwrap(api.post('/finance/khata/reminders/run-scheduled')),
    onSuccess: (res) => {
      toast.success(`Scheduled reminders evaluated: ${res.sentCount} sent, ${res.skippedCount} skipped`);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const summary = query.data?.summary || {};

  return (
    <div>
      <div className={selectedFarmerId ? 'no-print' : ''}>
      <PageHeader
        title="Digital Khata"
        subtitle="Farmer-wise financial ledger, harvest credit history, outstanding balances, and Hindi payment reminders"
        actions={
          canSendReminders ? (
            <Button variant="outline" icon={Send} loading={scheduledMut.isPending} onClick={() => scheduledMut.mutate()}>
              Run Scheduled Reminders
            </Button>
          ) : null
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Farmers with History" value={summary.totalFarmers ?? 0} icon={BookOpen} />
        <StatCard title="Total Invoiced" value={formatINR(summary.totalInvoiced)} icon={IndianRupee} tone="info" />
        <StatCard title="Total Collected" value={formatINR(summary.totalCollected)} icon={Wallet} tone="success" />
        <StatCard
          title="Total Outstanding"
          value={formatINR(summary.totalOutstanding)}
          subtitle={`Overdue: ${formatINR(summary.totalOverdue)}`}
          icon={AlertTriangle}
          tone={summary.totalOverdue > 0 ? 'danger' : 'warning'}
        />
      </div>

      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search farmer name, ID, village..." />
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input
            type="checkbox"
            className="accent-[#287A50]"
            checked={onlyOutstanding}
            onChange={(e) => setOnlyOutstanding(e.target.checked)}
          />
          Show outstanding balances only
        </label>
      </FilterBar>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          rowKey="farmerId"
          onRowClick={(r) => setSelectedFarmerId(r.farmerId)}
          emptyTitle="No farmer ledger entries yet"
          emptyDescription="Entries appear automatically when invoices and payments are recorded."
          columns={[
            { key: 'farmerId', label: 'Farmer ID' },
            { key: 'farmerName', label: 'Farmer' },
            { key: 'phone', label: 'Contact', render: (r) => r.phone || '—' },
            { key: 'villageName', label: 'Village' },
            { key: 'totalInvoiced', label: 'Invoiced', align: 'right', render: (r) => formatINR(r.totalInvoiced) },
            { key: 'totalPaid', label: 'Paid', align: 'right', render: (r) => formatINR(r.totalPaid) },
            { key: 'outstandingBalance', label: 'Outstanding', align: 'right', render: (r) => formatINR(r.outstandingBalance) },
            { key: 'overdueAmount', label: 'Overdue', align: 'right', render: (r) => formatINR(r.overdueAmount) },
            {
              key: 'paymentStatus',
              label: 'Status',
              render: (r) => (
                <div className="flex items-center gap-1">
                  <StatusBadge status={r.paymentStatus} />
                  {r.isOverdue && <StatusBadge status="OVERDUE" />}
                </div>
              ),
            },
            { key: 'nextDueDate', label: 'Due Date', render: (r) => formatDateIST(r.nextDueDate) },
            { key: 'expectedMandiDate', label: 'Mandi Date', render: (r) => formatDateIST(r.expectedMandiDate) },
            {
              key: 'actions',
              label: 'Reminder',
              align: 'right',
              render: (r) =>
                r.outstandingBalance > 0 ? (
                  canSendReminders ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={MessageCircle}
                      loading={remindMut.isPending && remindMut.variables === r.farmerId}
                      onClick={(e) => {
                        e.stopPropagation();
                        remindMut.mutate(r.farmerId);
                      }}
                    >
                      Hindi Alert
                    </Button>
                  ) : (
                    <StatusBadge status="PENDING" label="Due" tone="warning" />
                  )
                ) : (
                  <StatusBadge status="PAID" label="Settled" />
                ),
            },
          ]}
        />
      )}
      </div>

      <Drawer
        open={Boolean(selectedFarmerId)}
        onClose={() => setSelectedFarmerId(null)}
        title={ledgerQuery.data?.farmerName || 'Farmer Digital Khata'}
        subtitle={ledgerQuery.data ? `${ledgerQuery.data.villageName} · ID: ${ledgerQuery.data.farmerId}` : ''}
      >
        {ledgerQuery.isLoading && <LoadingSkeleton rows={6} />}
        {ledgerQuery.isError && <ErrorState message={extractErrorMessage(ledgerQuery.error)} />}
        {ledgerQuery.data && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-app-bg p-4">
              <div>
                <p className="text-[12px] text-muted">
                  Authoritative Running Balance {ledgerQuery.data.phone ? `· ${ledgerQuery.data.phone}` : ''}
                </p>
                <p className="text-[22px] font-semibold text-ink">{formatINRPrecise(ledgerQuery.data.currentBalance)}</p>
              </div>
              <div className="flex gap-2 no-print">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate(`/finance/khata/${encodeURIComponent(ledgerQuery.data.farmerId)}`)}
                >
                  Full Statement
                </Button>
                <Button variant="outline" size="sm" icon={Printer} onClick={() => window.print()}>
                  Print Statement
                </Button>
                {canSendReminders && ledgerQuery.data.currentBalance > 0 && (
                  <Button
                    size="sm"
                    icon={MessageCircle}
                    loading={remindMut.isPending && remindMut.variables === ledgerQuery.data.farmerId}
                    onClick={() => remindMut.mutate(ledgerQuery.data.farmerId)}
                  >
                    Send Hindi Reminder
                  </Button>
                )}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[14px] font-semibold text-ink">Khata Transactions</h3>
              <DataTable
                data={ledgerQuery.data.ledger}
                emptyTitle="No ledger transactions"
                columns={[
                  { key: 'occurredAt', label: 'Date', render: (r) => formatDateIST(r.occurredAt) },
                  { key: 'description', label: 'Transaction' },
                  { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit > 0 ? formatINRPrecise(r.debit) : '—') },
                  { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit > 0 ? formatINRPrecise(r.credit) : '—') },
                  { key: 'runningBalance', label: 'Balance', align: 'right', render: (r) => formatINRPrecise(r.runningBalance) },
                ]}
              />
            </div>

            <div>
              <h3 className="mb-2 text-[14px] font-semibold text-ink">Payment Reminder History</h3>
              <DataTable
                data={ledgerQuery.data.reminderHistory || []}
                emptyTitle="No payment reminders sent yet"
                columns={[
                  { key: 'code', label: 'Ref #' },
                  { key: 'createdAt', label: 'Sent', render: (r) => formatDateIST(r.createdAt) },
                  { key: 'channel', label: 'Channel' },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
