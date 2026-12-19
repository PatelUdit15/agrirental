import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Phone, MapPin, Tractor, ArrowRight, Wrench, Fuel, ClipboardCheck } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { formatDateTimeIST, formatINRPrecise, extractErrorMessage } from '../../utils/format.js';

export default function OperatorJobDetailPage() {
  const { id } = useParams();
  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  if (isLoading) return <LoadingSkeleton rows={4} variant="cards" />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const hours = job?.approvedWorkHours?.[0];

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${job.jobNumber} — ${job.rentalServiceName}`}
        subtitle={`Booking Ref: ${job.bookingRef}`}
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-card border border-border bg-card p-card space-y-3">
          <h3 className="text-[15px] font-semibold text-ink">Farmer & Field Assignment</h3>
          <dl className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <dt className="text-muted">Job Reference</dt>
              <dd className="font-semibold text-ink">{job.jobNumber}</dd>
            </div>
            <div>
              <dt className="text-muted">Booking Reference</dt>
              <dd className="font-semibold text-ink">{job.bookingRef}</dd>
            </div>
            <div>
              <dt className="text-muted">Farmer Name</dt>
              <dd className="font-semibold text-ink">{job.farmerNameSnapshot}</dd>
            </div>
            <div>
              <dt className="text-muted">Authorized Contact</dt>
              <dd className="font-medium text-primary">
                {job.farmerPhoneSnapshot ? (
                  <a href={`tel:${job.farmerPhoneSnapshot}`} className="inline-flex items-center gap-1 hover:underline">
                    <Phone className="h-3.5 w-3.5" /> {job.farmerPhoneSnapshot}
                  </a>
                ) : (
                  'Not listed'
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Village & Field</dt>
              <dd className="font-medium text-ink flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-muted shrink-0" />
                {job.villageNameSnapshot} · {job.fieldNameSnapshot}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Crop Type</dt>
              <dd className="font-medium text-ink">{job.cropType}</dd>
            </div>
            <div>
              <dt className="text-muted">Registered / Est. Area</dt>
              <dd className="font-medium text-ink">
                {job.registeredAreaOriginal ? `${job.registeredAreaOriginal} (${job.registeredAreaAcres} ac)` : `${job.estimatedAcres} acres`}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Rate Snapshot</dt>
              <dd className="font-semibold text-ink">
                {formatINRPrecise(job.appliedRateSnapshot)} / {job.billingUnit}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Scheduled Start</dt>
              <dd className="font-medium text-ink">{formatDateTimeIST(job.scheduledStartAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">Scheduled End</dt>
              <dd className="font-medium text-ink">{formatDateTimeIST(job.scheduledEndAt)}</dd>
            </div>
          </dl>

          {job.fieldAccessNotes && (
            <div className="rounded-btn border border-border bg-app-bg p-3 text-[13px]">
              <span className="font-semibold text-ink">Field Access Instructions: </span>
              <span className="text-muted">{job.fieldAccessNotes}</span>
            </div>
          )}
        </div>

        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <h3 className="text-[15px] font-semibold text-ink">Assigned Resources (Read-Only)</h3>
          <div className="space-y-2">
            {(job.resources || []).map((res) => (
              <div key={res.id} className="flex items-center justify-between rounded-btn border border-border bg-app-bg/50 px-3 py-2.5 text-[13px]">
                <div className="flex items-center gap-2">
                  <Tractor className="h-4 w-4 text-primary" />
                  <div>
                    <p className="font-semibold text-ink">
                      {res.equipmentNameSnapshot || res.operatorNameSnapshot}
                    </p>
                    <p className="text-[12px] text-muted">
                      {res.equipmentCodeSnapshot || res.operatorId} · {res.resourceRole}
                    </p>
                  </div>
                </div>
                {res.isPrimary && <StatusBadge status="ACTIVE" label="Primary" />}
              </div>
            ))}
          </div>

          {hours && (
            <div className="rounded-btn border border-primary/25 bg-secondary/25 p-3 text-[13px]">
              <p className="font-semibold text-ink">Current Calculated Hours & Charge</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <span>Engine Hours: <strong>{hours.engineHours}</strong></span>
                <span>Billable Hours: <strong>{hours.approvedBillableHours}</strong></span>
                <span>Downtime: <strong>{hours.approvedNonBillableDowntimeHrs} hrs</strong></span>
                <span>Expected Charge: <strong>{formatINRPrecise(hours.expectedChargeAmount)}</strong></span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-2">
            <Link to={`/operator/jobs/${job.id}/execute`}>
              <Button variant="primary" className="w-full min-h-[44px]" icon={ArrowRight}>
                Job Execution
              </Button>
            </Link>
            <Link to={`/operator/jobs/${job.id}/verification`}>
              <Button variant="secondary" className="w-full min-h-[44px]" icon={ClipboardCheck}>
                Farmer Verify
              </Button>
            </Link>
            <Link to={`/operator/jobs/${job.id}/fuel`}>
              <Button variant="outline" className="w-full min-h-[44px]" icon={Fuel}>
                Log Fuel
              </Button>
            </Link>
            <Link to={`/operator/jobs/${job.id}/breakdown`}>
              <Button variant="danger" className="w-full min-h-[44px]" icon={Wrench}>
                Breakdown
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
