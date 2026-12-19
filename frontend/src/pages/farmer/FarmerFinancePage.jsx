import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IndianRupee, Wallet, BookOpen, FileText, Printer, Info } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Button,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatINR, formatDateIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerFinancePage() {
  const { t } = useLanguage();
  const [tab, setTab] = useState('invoices');
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [selectedPayment, setSelectedPayment] = useState(null);

  const { data: summaryData, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['farmer-finance-summary'],
    queryFn: async () => (await api.get('/farmer/finance/summary')).data?.data,
  });

  const { data: invoicesData } = useQuery({
    queryKey: ['farmer-invoices'],
    queryFn: async () => (await api.get('/farmer/finance/invoices')).data?.data?.items || [],
  });

  const { data: paymentsData } = useQuery({
    queryKey: ['farmer-payments'],
    queryFn: async () => (await api.get('/farmer/finance/payments')).data?.data?.items || [],
  });

  const { data: khataData } = useQuery({
    queryKey: ['farmer-khata'],
    queryFn: async () => (await api.get('/farmer/finance/khata')).data?.data,
  });

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={6} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const summary = summaryData || {};
  const invoices = invoicesData || [];
  const payments = paymentsData || [];
  const khataEntries = khataData?.entries || khataData?.transactions || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader title={t('financeTitle')} subtitle={t('financeSubtitle')} />

        <div className="flex items-start gap-2 rounded-btn border border-info/30 bg-[#eff6ff] px-4 py-3 text-[13px] text-ink">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" />
          <span>{t('readOnlyNote')}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard title={t('totalInvoiced')} value={formatINR(summary.totalInvoiced ?? 0)} icon={FileText} />
          <StatCard title={t('totalPaid')} value={formatINR(summary.totalPaid ?? 0)} icon={Wallet} />
          <StatCard title={t('outstandingBalance')} value={formatINR(summary.outstandingBalance ?? 0)} icon={IndianRupee} />
          <StatCard
            title={t('overdueAmount')}
            value={formatINR(summary.overdueAmount ?? 0)}
            icon={BookOpen}
            subtitle={summary.expectedMandiDate ? `${t('mandiDate')}: ${formatDateIST(summary.expectedMandiDate)}` : undefined}
          />
        </div>

        <div className="flex gap-2 overflow-x-auto border-b border-border">
          {[
            { id: 'invoices', label: `${t('tabInvoices')} (${invoices.length})` },
            { id: 'payments', label: `${t('tabPayments')} (${payments.length})` },
            { id: 'khata', label: t('tabKhata') },
          ].map((tb) => (
            <button
              key={tb.id}
              type="button"
              onClick={() => setTab(tb.id)}
              className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors ${
                tab === tb.id ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {tb.label}
            </button>
          ))}
        </div>

        {tab === 'invoices' && (
          invoices.length === 0 ? (
            <EmptyState title={t('noInvoicesTitle')} description={t('noInvoicesDesc')} icon={FileText} />
          ) : (
            <div className="space-y-3">
              {invoices.map((inv) => (
                <div key={inv.id} className="rounded-card border border-border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[15px] font-semibold text-ink">{inv.invoiceNumber}</p>
                      <p className="text-[12px] text-muted">
                        {formatDateIST(inv.issuedAt)} · {t('dueDate')}: {formatDateIST(inv.dueDate)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        status={inv.isOverdue ? 'OVERDUE' : inv.status}
                        label={inv.isOverdue ? t('status_OVERDUE') : t(`status_${inv.status}`)}
                      />
                      <Button size="sm" variant="outline" icon={Printer} onClick={() => setSelectedInvoice(inv)}>
                        {t('print')}
                      </Button>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-3 rounded-btn bg-app-bg p-3 text-[13px]">
                    <div>
                      <p className="text-[11px] text-muted">{t('totalInvoiced')}</p>
                      <p className="font-semibold text-ink">{formatINR(inv.totalAmount)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('totalPaid')}</p>
                      <p className="font-semibold text-success">{formatINR(inv.paidAmount)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('outstandingBalance')}</p>
                      <p className="font-semibold text-danger">{formatINR(inv.outstandingAmount)}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'payments' && (
          payments.length === 0 ? (
            <EmptyState title={t('noPaymentsTitle')} description={t('noPaymentsDesc')} icon={Wallet} />
          ) : (
            <div className="space-y-3">
              {payments.map((p) => (
                <div key={p.id} className="rounded-card border border-border bg-card p-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[15px] font-semibold text-ink">{p.paymentNumber}</p>
                    <p className="text-[12px] text-muted">
                      {formatDateIST(p.collectedAt)} · {p.method} {p.referenceNumber ? `· Ref: ${p.referenceNumber}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[18px] font-bold text-success">{formatINR(p.amount)}</span>
                    <Button size="sm" variant="outline" icon={Printer} onClick={() => setSelectedPayment(p)}>
                      {t('print')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'khata' && (
          <div className="overflow-x-auto rounded-card border border-border bg-card">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-border bg-app-bg text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Type / Ref</th>
                  <th className="px-4 py-3 text-right">{t('debit')}</th>
                  <th className="px-4 py-3 text-right">{t('credit')}</th>
                  <th className="px-4 py-3 text-right">{t('balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {khataEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted">
                      {t('noInvoicesTitle')}
                    </td>
                  </tr>
                ) : (
                  khataEntries.map((row, idx) => (
                    <tr key={row.id || idx}>
                      <td className="whitespace-nowrap px-4 py-3">{formatDateIST(row.occurredAt || row.date)}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">{row.description || row.type}</p>
                        {row.referenceCode && <p className="text-[11px] text-muted">{row.referenceCode}</p>}
                      </td>
                      <td className="px-4 py-3 text-right text-danger">
                        {row.direction === 'DEBIT' ? formatINR(row.amount) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-success">
                        {row.direction === 'CREDIT' ? formatINR(row.amount) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-ink">
                        {row.runningBalance != null ? formatINR(row.runningBalance) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Printable Invoice Modal */}
        <Modal
          open={Boolean(selectedInvoice)}
          onClose={() => setSelectedInvoice(null)}
          title={`${t('invoiceNumber')}: ${selectedInvoice?.invoiceNumber || ''}`}
          size="md"
        >
          {selectedInvoice && (
            <div className="space-y-4">
              <div className="rounded-btn border border-border p-4 space-y-3">
                <div className="flex justify-between">
                  <div>
                    <p className="font-semibold text-ink">Dharti Agri Rentals</p>
                    <p className="text-[12px] text-muted">{summary.farmerName} · {summary.villageName}</p>
                  </div>
                  <div className="text-right text-[12px]">
                    <p className="font-semibold">{selectedInvoice.invoiceNumber}</p>
                    <p className="text-muted">{formatDateIST(selectedInvoice.issuedAt)}</p>
                  </div>
                </div>
                <table className="w-full text-[12px] border-t border-border">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-2">Service</th>
                      <th className="py-2 text-right">Qty</th>
                      <th className="py-2 text-right">Rate</th>
                      <th className="py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {selectedInvoice.items?.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2">{it.serviceName}</td>
                        <td className="py-2 text-right">{it.quantity} {it.billingUnit}</td>
                        <td className="py-2 text-right">{formatINR(it.unitRate)}</td>
                        <td className="py-2 text-right font-medium">{formatINR(it.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="border-t border-border pt-2 text-right text-[13px] space-y-1">
                  <p>Total: <strong>{formatINR(selectedInvoice.totalAmount)}</strong></p>
                  <p className="text-success">Paid: <strong>{formatINR(selectedInvoice.paidAmount)}</strong></p>
                  <p className="text-danger">Outstanding: <strong>{formatINR(selectedInvoice.outstandingAmount)}</strong></p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setSelectedInvoice(null)}>{t('close')}</Button>
                <Button icon={Printer} onClick={() => window.print()}>{t('print')}</Button>
              </div>
            </div>
          )}
        </Modal>

        {/* Printable Payment Receipt Modal */}
        <Modal
          open={Boolean(selectedPayment)}
          onClose={() => setSelectedPayment(null)}
          title={`${t('paymentNumber')}: ${selectedPayment?.paymentNumber || ''}`}
          size="sm"
        >
          {selectedPayment && (
            <div className="space-y-4">
              <div className="rounded-btn border border-border p-4 text-[13px] space-y-2">
                <p className="font-semibold text-ink">Dharti Agri Rentals — Payment Receipt</p>
                <p>{t('paymentNumber')}: <strong>{selectedPayment.paymentNumber}</strong></p>
                <p>Date: <strong>{formatDateIST(selectedPayment.collectedAt)}</strong></p>
                <p>{t('paymentMethod')}: <strong>{selectedPayment.method}</strong></p>
                {selectedPayment.referenceNumber && <p>Ref: <strong>{selectedPayment.referenceNumber}</strong></p>}
                <p className="pt-2 text-[20px] font-bold text-success">{formatINR(selectedPayment.amount)}</p>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setSelectedPayment(null)}>{t('close')}</Button>
                <Button icon={Printer} onClick={() => window.print()}>{t('print')}</Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </FarmerPortalShell>
  );
}
