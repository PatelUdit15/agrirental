import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function OperatorNotificationsPage() {
  const { data: items, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'notifications'],
    queryFn: operatorApi.getNotifications,
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operator Notifications"
        subtitle="Job assignments, dispute alerts, inspection warnings, and breakdown updates"
      />

      {!items || items.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet" description="Operational alerts for your jobs will appear here." />
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <div key={n.id} className="rounded-card border border-border bg-card p-card space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[14px] font-semibold text-ink">{n.subject || n.eventType}</p>
                <div className="flex items-center gap-2">
                  <StatusBadge status={n.channel} />
                  <StatusBadge status={n.status} />
                </div>
              </div>
              <p className="text-[13px] text-ink whitespace-pre-line">{n.message}</p>
              <p className="text-[11px] text-muted">
                {formatDateTimeIST(n.createdAt)} · Provider: {n.providerName}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
