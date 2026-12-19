import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  Clock,
  CheckCircle2,
  ClipboardCheck,
  IndianRupee,
  Wallet,
  Wrench,
  Shield,
  MapPin,
  PlusCircle,
  Bell,
  RefreshCw,
  Wheat,
  AlertTriangle,
  Tractor,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Button,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatINR, formatDateTimeIST, formatDateIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerDashboardPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['farmer-dashboard'],
    queryFn: async () => {
      const res = await api.get('/farmer/dashboard');
      return res.data?.data;
    },
  });

  if (isLoading) {
    return (
      <FarmerPortalShell>
        <LoadingSkeleton rows={6} />
      </FarmerPortalShell>
    );
  }

  if (isError) {
    return (
      <FarmerPortalShell>
        <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />
      </FarmerPortalShell>
    );
  }

  const farmer = data?.farmer || {};
  const kpis = data?.kpis || {};
  const upcomingBookings = data?.upcomingBookings || [];
  const activeToolRentals = data?.activeToolRentals || [];
  const recentNotifications = data?.recentNotifications || [];
  const strawReaperFollowUps = data?.strawReaperFollowUps || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader
          title={`${t('welcome')}, ${farmer.fullName || ''}`}
          subtitle={`${farmer.villageName ? `${farmer.villageName}, ${farmer.district || ''} · ` : ''}${t('dashboardSubtitle')}`}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
                {t('refresh')}
              </Button>
              <Button icon={PlusCircle} onClick={() => navigate('/farmer/book')}>
                {t('navBook')}
              </Button>
            </div>
          }
        />

        {/* Pending Work Verification Banner */}
        {kpis.awaitingVerification > 0 && (
          <div className="flex flex-col gap-3 rounded-card border border-warning/40 bg-[#fffbeb] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <ClipboardCheck className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
              <div>
                <p className="text-[14px] font-semibold text-ink">{t('verifyAlertTitle')}</p>
                <p className="text-[13px] text-muted">
                  {t('verifyAlertDesc', { count: kpis.awaitingVerification })}
                </p>
              </div>
            </div>
            <Button size="sm" onClick={() => navigate('/farmer/verifications')}>
              {t('goVerify')}
            </Button>
          </div>
        )}

        {/* Overdue Tool Alert */}
        {kpis.overdueToolRentals > 0 && (
          <div className="flex flex-col gap-3 rounded-card border border-danger/30 bg-[#fef2f2] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
              <div>
                <p className="text-[14px] font-semibold text-danger">
                  {kpis.overdueToolRentals} {t('status_OVERDUE')}
                </p>
                <p className="text-[13px] text-ink/80">
                  {t('toolsSubtitle')}
                </p>
              </div>
            </div>
            <Button size="sm" variant="danger" onClick={() => navigate('/farmer/tools')}>
              {t('navTools')}
            </Button>
          </div>
        )}

        {/* KPI Grid */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            title={t('kpiUpcoming')}
            value={kpis.upcomingActiveBookings ?? 0}
            icon={CalendarClock}
          />
          <StatCard
            title={t('kpiPending')}
            value={kpis.pendingRequests ?? 0}
            icon={Clock}
          />
          <StatCard
            title={t('kpiCompleted')}
            value={kpis.completedJobs ?? 0}
            icon={CheckCircle2}
          />
          <StatCard
            title={t('kpiVerify')}
            value={kpis.awaitingVerification ?? 0}
            icon={ClipboardCheck}
          />
          <StatCard
            title={t('kpiOutstanding')}
            value={formatINR(kpis.outstandingBalance ?? 0)}
            icon={IndianRupee}
            subtitle={kpis.overdueAmount > 0 ? `${t('overdueAmount')}: ${formatINR(kpis.overdueAmount)}` : undefined}
          />
          <StatCard
            title={t('kpiPaid')}
            value={formatINR(kpis.totalPaid ?? 0)}
            icon={Wallet}
          />
          <StatCard
            title={t('kpiActiveTools')}
            value={kpis.activeToolRentals ?? 0}
            icon={Wrench}
          />
          <StatCard
            title={t('kpiDeposit')}
            value={formatINR(kpis.depositHeld ?? 0)}
            icon={Shield}
          />
        </div>

        {/* Quick Actions */}
        <div className="rounded-card border border-border bg-card p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-ink">{t('quickActions')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: t('navBook'), icon: PlusCircle, to: '/farmer/book' },
              { label: t('navFields'), icon: MapPin, to: '/farmer/fields' },
              { label: t('navBookings'), icon: CalendarClock, to: '/farmer/bookings' },
              { label: t('navVerifications'), icon: ClipboardCheck, to: '/farmer/verifications' },
              { label: t('navTools'), icon: Wrench, to: '/farmer/tools' },
              { label: t('navFinance'), icon: IndianRupee, to: '/farmer/finance' },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.to}
                  type="button"
                  onClick={() => navigate(action.to)}
                  className="flex flex-col items-center gap-2 rounded-btn border border-border bg-app-bg p-3.5 text-center transition-colors hover:border-primary hover:bg-secondary/40"
                >
                  <Icon className="h-5 w-5 text-primary" />
                  <span className="text-[12px] font-medium text-ink">{action.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Upcoming Bookings */}
          <div className="rounded-card border border-border bg-card p-5 lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">{t('upcomingBookingsTitle')}</h2>
              <Button variant="ghost" size="sm" onClick={() => navigate('/farmer/bookings')}>
                {t('viewAll')}
              </Button>
            </div>
            {upcomingBookings.length === 0 ? (
              <EmptyState
                title={t('noBookingsTitle')}
                description={t('noBookingsDesc')}
                icon={Tractor}
              />
            ) : (
              <div className="space-y-3">
                {upcomingBookings.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-btn border border-border bg-app-bg/60 p-4 transition-colors hover:border-primary/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[14px] font-semibold text-ink">
                          {b.serviceName} <span className="text-[12px] font-normal text-muted">({b.code})</span>
                        </p>
                        <p className="text-[12px] text-muted">
                          {b.fieldName} · {formatDateTimeIST(b.requestedStart)}
                        </p>
                      </div>
                      <StatusBadge
                        status={b.lifecycleStatus}
                        label={t(`status_${b.lifecycleStatus}`)}
                      />
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink/80">
                      {b.queuePosition != null && (
                        <span>
                          {t('queuePos')}: <strong>#{b.queuePosition}</strong>
                        </span>
                      )}
                      {b.assignedEquipment?.length > 0 && (
                        <span>
                          {t('assignedMachine')}:{' '}
                          <strong>{b.assignedEquipment.map((e) => e.label).join(', ')}</strong>
                        </span>
                      )}
                      {b.assignedOperator && (
                        <span>
                          {t('assignedOperator')}: <strong>{b.assignedOperator}</strong>
                        </span>
                      )}
                    </div>
                    {b.weatherDelay && (
                      <p className="mt-2 rounded bg-[#fffbeb] px-2.5 py-1 text-[12px] text-warning">
                        {t('weatherDelay')}: {b.weatherDelay.reason} ({t('priorityPreserved')})
                      </p>
                    )}
                    {b.breakdownUpdate && (
                      <p className="mt-2 rounded bg-[#fef2f2] px-2.5 py-1 text-[12px] text-danger">
                        {t('breakdownUpdate')}: {b.breakdownUpdate.reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Notifications + Straw Reaper + Tools */}
          <div className="space-y-6">
            <div className="rounded-card border border-border bg-card p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                  <Bell className="h-4 w-4 text-primary" />
                  {t('recentNotificationsTitle')}
                </h2>
                <Button variant="ghost" size="sm" onClick={() => navigate('/farmer/notifications')}>
                  {t('viewAll')}
                </Button>
              </div>
              {recentNotifications.length === 0 ? (
                <p className="text-[13px] text-muted">{t('noNotifications')}</p>
              ) : (
                <div className="space-y-2.5">
                  {recentNotifications.slice(0, 4).map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-btn border p-3 text-[12px] ${
                        n.isRead ? 'border-border bg-card' : 'border-primary/30 bg-secondary/25'
                      }`}
                    >
                      <p className="font-medium text-ink">{n.subject || n.eventType}</p>
                      <p className="mt-0.5 line-clamp-2 text-muted">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {strawReaperFollowUps.length > 0 && (
              <div className="rounded-card border border-primary/30 bg-secondary/30 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                    <Wheat className="h-4 w-4 text-primary" />
                    {t('strawReaperAlert')}
                  </h2>
                  <Button variant="ghost" size="sm" onClick={() => navigate('/farmer/straw-reaper')}>
                    {t('viewAll')}
                  </Button>
                </div>
                <div className="mt-2 space-y-2">
                  {strawReaperFollowUps.map((f) => (
                    <div key={f.id} className="rounded-btn bg-card p-2.5 text-[12px]">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-ink">{f.code}</span>
                        <StatusBadge status={f.status} label={t(`status_${f.status}`)} />
                      </div>
                      <p className="mt-0.5 text-muted">
                        {f.fieldName} · {f.actualHarvestedAcres} acres
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeToolRentals.length > 0 && (
              <div className="rounded-card border border-border bg-card p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold text-ink">{t('kpiActiveTools')}</h2>
                  <Button variant="ghost" size="sm" onClick={() => navigate('/farmer/tools')}>
                    {t('viewAll')}
                  </Button>
                </div>
                <div className="space-y-2">
                  {activeToolRentals.map((r) => (
                    <div key={r.id} className="rounded-btn border border-border p-2.5 text-[12px]">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-ink">{r.equipmentName}</span>
                        <StatusBadge status={r.status} label={t(`status_${r.status}`)} />
                      </div>
                      <p className="mt-0.5 text-muted">
                        {t('expectedReturn')}: {formatDateIST(r.expectedReturnAt)}
                        {r.overdueDays > 0 && (
                          <span className="ml-2 font-semibold text-danger">
                            ({r.overdueDays} {t('overdueDays')})
                          </span>
                        )}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </FarmerPortalShell>
  );
}
