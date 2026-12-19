import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, RefreshCw } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  StatusBadge,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerNotificationsPage() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['farmer-notifications'],
    queryFn: async () => (await api.get('/farmer/notifications?limit=100')).data?.data,
  });

  const markReadMutation = useMutation({
    mutationFn: async (id) => (await api.patch(`/farmer/notifications/${id}/read`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['farmer-notifications'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const markAllMutation = useMutation({
    mutationFn: async () => (await api.post('/farmer/notifications/read-all')).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['farmer-notifications'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={5} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const items = data?.items || [];
  const unreadCount = data?.unreadCount ?? 0;

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader
          title={t('notificationsTitle')}
          subtitle={t('notificationsSubtitle')}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
                {t('refresh')}
              </Button>
              {unreadCount > 0 && (
                <Button icon={CheckCheck} loading={markAllMutation.isPending} onClick={() => markAllMutation.mutate()}>
                  {t('markAllRead')} ({unreadCount})
                </Button>
              )}
            </div>
          }
        />

        {items.length === 0 ? (
          <EmptyState title={t('noNotifications')} description="" icon={Bell} />
        ) : (
          <div className="space-y-3">
            {items.map((n) => (
              <div
                key={n.id}
                className={`rounded-card border p-4 transition-colors ${
                  n.isRead ? 'border-border bg-card' : 'border-primary/40 bg-secondary/25'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-semibold text-ink">{n.subject || n.eventType}</p>
                    <p className="mt-1 text-[13px] text-ink/90 whitespace-pre-line">{n.message}</p>
                    <p className="mt-2 text-[11px] text-muted">{formatDateTimeIST(n.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={n.status} />
                    {!n.isRead && (
                      <Button size="sm" variant="outline" onClick={() => markReadMutation.mutate(n.id)}>
                        {t('markRead')}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </FarmerPortalShell>
  );
}
