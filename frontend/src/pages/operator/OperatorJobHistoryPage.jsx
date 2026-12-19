import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { History, FileCheck2 } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function OperatorJobHistoryPage() {
  const { id } = useParams();
  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const timeline = job.statusHistories?.length ? job.statusHistories : job.logs || [];

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Job Activity & Audit Timeline: ${job.jobNumber}`}
        subtitle="Chronological backend-persisted status transitions, disputes & corrections"
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Status History ({timeline.length})</h3>
        </div>
        <div className="space-y-2.5">
          {timeline.map((entry) => (
            <div key={entry.id} className="rounded-btn border border-border bg-app-bg/50 p-3 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">
                  {entry.fromStatus ? `${entry.fromStatus} → ${entry.toStatus}` : entry.toStatus}
                </span>
                <span className="text-[11px] text-muted">{formatDateTimeIST(entry.occurredAt || entry.createdAt)}</span>
              </div>
              {(entry.reason || entry.notes) && (
                <p className="mt-1 text-[12px] text-ink">{entry.reason ? `[${entry.reason}] ` : ''}{entry.notes || ''}</p>
              )}
              <p className="mt-0.5 text-[11px] text-muted">
                Actor: {entry.actorName || 'System'} ({entry.actorRole || '—'})
              </p>
            </div>
          ))}
        </div>
      </div>

      {(job.measurementCorrections || []).length > 0 && (
        <div className="rounded-card border border-warning/30 bg-card p-card space-y-3">
          <div className="flex items-center gap-2 text-warning">
            <FileCheck2 className="h-5 w-5" />
            <h3 className="text-[16px] font-semibold text-ink">
              Authorized Measurement Corrections ({job.measurementCorrections.length})
            </h3>
          </div>
          {job.measurementCorrections.map((c) => (
            <div key={c.id} className="rounded-btn border border-border bg-app-bg p-3 text-[12px] space-y-1">
              <p className="font-semibold text-ink">{c.fieldType} — by {c.authorizedByName || c.authorizedByRole}</p>
              <p className="text-muted">Reason: {c.reason}</p>
              <p className="text-ink">
                Before: <code>{JSON.stringify(c.previousValue)}</code> → After: <code>{JSON.stringify(c.updatedValue)}</code>
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
