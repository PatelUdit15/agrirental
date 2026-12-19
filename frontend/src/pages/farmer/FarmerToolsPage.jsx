import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wrench, Shield, AlertTriangle, Package } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Button,
  Input,
  Textarea,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatINR, formatDateIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerToolsPage() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState('rentals');
  const [reqTool, setReqTool] = useState(null);
  const [startDate, setStartDate] = useState('');
  const [days, setDays] = useState('2');
  const [notes, setNotes] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['farmer-tool-rentals'],
    queryFn: async () => (await api.get('/farmer/tool-rentals')).data?.data,
  });

  const { data: toolsData } = useQuery({
    queryKey: ['farmer-available-tools'],
    queryFn: async () => (await api.get('/farmer/tools/available')).data?.data?.items || [],
  });

  const reqMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/farmer/tool-requests', payload)).data?.data,
    onSuccess: () => {
      toast.success(t('bookingSubmitted'));
      queryClient.invalidateQueries({ queryKey: ['farmer-tool-rentals'] });
      setReqTool(null);
      setNotes('');
      setTab('requests');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={5} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const rentals = data?.rentals || [];
  const requests = data?.requests || [];
  const summary = data?.summary || {};
  const availableTools = toolsData || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader title={t('toolsTitle')} subtitle={t('toolsSubtitle')} />

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard title={t('kpiActiveTools')} value={summary.activeCount ?? 0} icon={Wrench} />
          <StatCard title={t('status_OVERDUE')} value={summary.overdueCount ?? 0} icon={AlertTriangle} />
          <StatCard title={t('depositHeld')} value={formatINR(summary.totalDepositHeld ?? 0)} icon={Shield} />
          <StatCard title={t('depositRefunded')} value={formatINR(summary.totalDepositRefunded ?? 0)} icon={Package} />
        </div>

        <div className="flex gap-2 overflow-x-auto border-b border-border">
          {[
            { id: 'rentals', label: `${t('tabMyRentals')} (${rentals.length})` },
            { id: 'available', label: `${t('tabAvailableTools')} (${availableTools.length})` },
            { id: 'requests', label: `${t('tabMyRequests')} (${requests.length})` },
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

        {tab === 'rentals' && (
          rentals.length === 0 ? (
            <EmptyState title={t('noRentalsTitle')} description={t('noRentalsDesc')} icon={Wrench} />
          ) : (
            <div className="space-y-4">
              {rentals.map((r) => (
                <div key={r.id} className="rounded-card border border-border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[15px] font-semibold text-ink">
                        {r.equipmentName} <span className="text-[12px] font-normal text-muted">({r.rentalCode})</span>
                      </h3>
                      <p className="text-[12px] text-muted">
                        {formatDateIST(r.checkedOutAt)} → {t('expectedReturn')}: {formatDateIST(r.expectedReturnAt)}
                        {r.actualReturnAt ? ` · ${t('actualReturn')}: ${formatDateIST(r.actualReturnAt)}` : ''}
                      </p>
                    </div>
                    <StatusBadge status={r.status} label={t(`status_${r.status}`)} />
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 rounded-btn bg-app-bg p-3 text-[12px] sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <p className="text-muted">{t('checkoutCondition')}</p>
                      <p className="font-semibold text-ink">{r.checkoutCondition}</p>
                    </div>
                    <div>
                      <p className="text-muted">{t('overdueDays')}</p>
                      <p className={`font-semibold ${r.overdueDays > 0 ? 'text-danger' : 'text-ink'}`}>
                        {r.overdueDays}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted">{t('rentalCharge')}</p>
                      <p className="font-semibold text-ink">{formatINR(r.plannedRentalCharge)}</p>
                    </div>
                    <div>
                      <p className="text-muted">{t('lateCharge')}</p>
                      <p className="font-semibold text-warning">{formatINR(r.lateRentalCharge)}</p>
                    </div>
                    <div>
                      <p className="text-muted">{t('damageDeduction')}</p>
                      <p className="font-semibold text-danger">{formatINR(r.approvedDamageCharge)}</p>
                    </div>
                    <div>
                      <p className="text-muted">{t('depositHeld')}</p>
                      <p className="font-semibold text-primary">
                        {r.deposit ? formatINR(r.deposit.balanceHeld) : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'available' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {availableTools.map((tool) => (
              <div key={tool.id} className="rounded-card border border-border bg-card p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[15px] font-semibold text-ink">{tool.name}</h3>
                    <p className="text-[12px] text-muted">{tool.equipmentCode} · {tool.typeName}</p>
                  </div>
                  <StatusBadge
                    status={tool.isAvailable ? 'AVAILABLE' : 'UNAVAILABLE'}
                    label={tool.isAvailable ? t('available') : t('unavailable')}
                  />
                </div>
                <div className="mt-4 flex items-center justify-between text-[13px]">
                  <span className="font-bold text-primary">{formatINR(tool.dailyRate)} / day</span>
                  <span className="text-muted">{t('securityDeposit')}: {formatINR(tool.securityDeposit)}</span>
                </div>
                <Button
                  className="mt-4 w-full"
                  disabled={!tool.isAvailable}
                  onClick={() => {
                    setReqTool(tool);
                    setStartDate('');
                    setDays('2');
                    setNotes('');
                  }}
                >
                  {t('requestTool')}
                </Button>
              </div>
            ))}
          </div>
        )}

        {tab === 'requests' && (
          requests.length === 0 ? (
            <EmptyState title={t('noRentalsTitle')} description={t('noRentalsDesc')} icon={Package} />
          ) : (
            <div className="space-y-3">
              {requests.map((q) => (
                <div key={q.id} className="rounded-card border border-border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-semibold text-ink">
                      {q.equipmentName} ({q.requestCode})
                    </p>
                    <p className="text-[12px] text-muted">
                      {formatDateIST(q.requestedStartDate)} · {q.requestedDays} day(s) · Est. {formatINR(q.estimatedRentalAmount)}
                    </p>
                  </div>
                  <StatusBadge status={q.status} />
                </div>
              ))}
            </div>
          )
        )}

        <Modal
          open={Boolean(reqTool)}
          onClose={() => setReqTool(null)}
          title={`${t('requestTool')} — ${reqTool?.name || ''}`}
          size="sm"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reqMutation.mutate({
                equipmentId: reqTool.id,
                requestedStartDate: new Date(startDate).toISOString(),
                requestedDays: Number(days),
                notes: notes || null,
                idempotencyKey: `trq-${reqTool.id}-${startDate}-${days}`,
              });
            }}
            className="space-y-4"
          >
            <Input
              label={t('startDate')}
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <Input
              label={t('daysNeeded')}
              type="number"
              min="1"
              max="30"
              required
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
            <div className="rounded-btn bg-secondary/40 p-3 text-[13px]">
              <p>{t('rentalCharge')}: <strong>{formatINR((reqTool?.dailyRate || 300) * Number(days || 1))}</strong></p>
              <p>{t('securityDeposit')}: <strong>{formatINR(reqTool?.securityDeposit || 1000)}</strong></p>
            </div>
            <Textarea
              label={t('bookingNotes')}
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setReqTool(null)}>{t('cancel')}</Button>
              <Button type="submit" loading={reqMutation.isPending}>{t('submit')}</Button>
            </div>
          </form>
        </Modal>
      </div>
    </FarmerPortalShell>
  );
}
