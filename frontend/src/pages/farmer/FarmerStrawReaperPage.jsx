import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Wheat, ShieldCheck, RefreshCw } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import {
  PageHeader,
  StatusBadge,
  Button,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerStrawReaperPage() {
  const { t } = useLanguage();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['farmer-straw-reaper'],
    queryFn: async () => (await api.get('/farmer/straw-reaper-followups')).data?.data,
  });

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={4} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const items = data?.items || [];
  const harvests = data?.harvestBookings || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader
          title={t('strawTitle')}
          subtitle={t('strawSubtitle')}
          actions={
            <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
              {t('refresh')}
            </Button>
          }
        />

        <div className="flex items-center gap-2 rounded-btn border border-primary/30 bg-secondary/40 px-4 py-2.5 text-[13px] text-ink">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <span>{t('duplicateProtected')}</span>
        </div>

        <section className="space-y-3">
          <h2 className="text-[15px] font-semibold text-ink">{t('linkedRequestsTitle')}</h2>
          {items.length === 0 ? (
            <EmptyState title={t('noStrawTitle')} description={t('noStrawDesc')} icon={Wheat} />
          ) : (
            <div className="space-y-3">
              {items.map((f) => (
                <div key={f.id} className="rounded-card border border-border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[15px] font-semibold text-ink">
                        {f.code} {f.childBookingCode ? `→ ${f.childBookingCode}` : ''}
                      </h3>
                      <p className="text-[12px] text-muted">
                        Harvest: {f.sourceBookingCode} · {f.fieldName} ({f.villageName})
                      </p>
                    </div>
                    <StatusBadge status={f.status} label={t(`status_${f.status}`)} />
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 rounded-btn bg-app-bg p-3 text-[12px] sm:grid-cols-3">
                    <div>
                      <p className="text-muted">{t('actualHarvestedAcres')}</p>
                      <p className="font-semibold text-primary">{f.actualHarvestedAcres} acres</p>
                    </div>
                    <div>
                      <p className="text-muted">{t('preferredDate')}</p>
                      <p className="font-semibold text-ink">{formatDateTimeIST(f.childRequestedStart)}</p>
                    </div>
                    <div>
                      <p className="text-muted">Note</p>
                      <p className="text-ink">{f.reason || '—'}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {harvests.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">{t('harvestBookingsTitle')}</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {harvests.map((h) => (
                <div key={h.id} className="rounded-card border border-border bg-card p-4 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-semibold text-ink">{h.serviceName} ({h.code})</p>
                    <p className="text-[12px] text-muted">{h.fieldName} · {h.estimatedAcres} acres</p>
                  </div>
                  <StatusBadge status={h.status} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </FarmerPortalShell>
  );
}
