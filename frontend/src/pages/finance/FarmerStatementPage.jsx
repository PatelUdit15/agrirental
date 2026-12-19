import React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Printer, MessageCircle } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import { PageHeader, Button, DataTable, StatusBadge, LoadingSkeleton, ErrorState } from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINRPrecise } from '../../utils/format.js';

export default function FarmerStatementPage() {
  const { user } = useAuth();
  const { farmerId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const canSendReminders = hasPermission(user, ['notifications:send']);

  const query = useQuery({
    queryKey: ['farmer-statement', farmerId],
    queryFn: () => unwrap(api.get(`/finance/khata/${encodeURIComponent(farmerId)}`)),
  });

  const remindMut = useMutation({
    mutationFn: () =>
      unwrap(api.post(`/finance/khata/${encodeURIComponent(farmerId)}/remind`, { channel: 'WHATSAPP', language: 'hi' })),
    onSuccess: (ntf) => toast.success(`Hindi reminder created (${ntf.status}): ${ntf.code}`),
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const data = query.data;

  return (
    <div>
      <PageHeader
        title={data ? `Farmer Statement — ${data.farmerName}` : 'Farmer Statement'}
        subtitle={data ? `${data.villageName} · ID: ${data.farmerId}${data.phone ? ` · ${data.phone}` : ''}` : ''}
        actions={
          <>
            <Button variant="outline" icon={ArrowLeft} onClick={() => navigate('/finance/khata')}>Back</Button>
            {canSendReminders && data?.currentBalance > 0 && (
              <Button variant="secondary" icon={MessageCircle} loading={remindMut.isPending} onClick={() => remindMut.mutate()}>
                Send Hindi Reminder
              </Button>
            )}
            <Button icon={Printer} onClick={() => window.print()}>Print Statement</Button>
          </>
        }
      />

      {query.isLoading && <LoadingSkeleton rows={6} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {data && (
        <div className="space-y-5 print-card rounded-card border border-border bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div>
              <h2 className="text-[18px] font-semibold text-sidebar">Dharti Agri Rentals — Digital Khata Statement</h2>
              <p className="text-[13px] text-muted">Calculated strictly from authoritative financial transactions (no duplicate obligations).</p>
            </div>
            <div className="text-right">
              <p className="text-[12px] text-muted">Authoritative Outstanding Balance</p>
              <p className="text-[24px] font-semibold text-ink">{formatINRPrecise(data.currentBalance)}</p>
            </div>
          </div>

          <DataTable
            data={data.ledger}
            emptyTitle="No transactions recorded for this farmer"
            columns={[
              { key: 'occurredAt', label: 'Date (IST)', render: (r) => formatDateIST(r.occurredAt) },
              { key: 'txnNumber', label: 'Txn #' },
              { key: 'description', label: 'Description' },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit > 0 ? formatINRPrecise(r.debit) : '—') },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit > 0 ? formatINRPrecise(r.credit) : '—') },
              { key: 'runningBalance', label: 'Running Balance', align: 'right', render: (r) => formatINRPrecise(r.runningBalance) },
            ]}
          />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[14px] font-semibold text-ink">Linked Invoices</h3>
              <DataTable
                data={data.invoices}
                onRowClick={(r) => navigate(`/finance/invoices/${r.id}`)}
                columns={[
                  { key: 'invoiceNumber', label: 'Invoice #' },
                  { key: 'totalAmount', label: 'Total', align: 'right', render: (r) => formatINRPrecise(r.totalAmount) },
                  { key: 'outstandingAmount', label: 'Due', align: 'right', render: (r) => formatINRPrecise(r.outstandingAmount) },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            </div>
            <div>
              <h3 className="mb-2 text-[14px] font-semibold text-ink">Reminder History</h3>
              <DataTable
                data={data.reminderHistory || []}
                emptyTitle="No reminders sent yet"
                columns={[
                  { key: 'code', label: 'Ref #' },
                  { key: 'createdAt', label: 'Date', render: (r) => formatDateIST(r.createdAt) },
                  { key: 'channel', label: 'Channel' },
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
