import React, { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, AlertTriangle, Wrench } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  Select,
  Textarea,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

const DEFAULT_ITEMS = [
  { key: 'physical_condition', label: 'Physical Condition & Guarding', status: 'OK', note: '' },
  { key: 'visible_damage', label: 'Visible Damage Check', status: 'OK', note: '' },
  { key: 'fuel_availability', label: 'Fuel Availability', status: 'OK', note: '' },
  { key: 'meter_condition', label: 'Engine-Hour Meter Condition', status: 'OK', note: '' },
  { key: 'attachment_condition', label: 'Attachment / Blades / Tynes', status: 'OK', note: '' },
  { key: 'tyre_condition', label: 'Tyre & Axle Condition', status: 'OK', note: '' },
  { key: 'oil_fuel_leak', label: 'Oil or Fuel Leakage Check', status: 'OK', note: '' },
  { key: 'safety_concerns', label: 'General Safety Clearance', status: 'OK', note: '' },
];

export default function OperatorJobInspectionPage() {
  const { id } = useParams();
  const toast = useToast();
  const queryClient = useQueryClient();

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const [equipmentId, setEquipmentId] = useState('');
  const [items, setItems] = useState(DEFAULT_ITEMS);
  const [notes, setNotes] = useState('');

  const inspectMut = useMutation({
    mutationFn: (payload) => operatorApi.submitInspection(id, payload),
    onSuccess: (res) => {
      if (res.hasCriticalIssue) {
        toast.error('Critical issue logged! Job start is blocked until cleared. Mechanic & Fleet notified.');
      } else {
        toast.success('Pre-job equipment inspection saved.');
      }
      setNotes('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const eqOptions = (job.resources || [])
    .filter((r) => r.equipmentId)
    .map((r) => ({
      value: r.equipmentId,
      label: `${r.equipmentCodeSnapshot || r.equipmentId} — ${r.equipmentNameSnapshot || r.resourceRole}`,
    }));
  const activeEqId = equipmentId || eqOptions[0]?.value || '';
  const activeEq = (job.resources || []).find((r) => r.equipmentId === activeEqId);

  const hasCritical = items.some((i) => i.status === 'CRITICAL');
  const hasIssue = items.some((i) => i.status === 'ISSUE');
  const overallResult = hasCritical ? 'CRITICAL_FAIL' : hasIssue ? 'CAUTION' : 'PASS';

  const updateItem = (idx, patch) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    inspectMut.mutate({
      equipmentId: activeEqId,
      equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
      overallResult,
      hasCriticalIssue: hasCritical,
      checklistItems: items,
      notes: notes || undefined,
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Pre-Job Safety Inspection: ${job.jobNumber}`}
        subtitle="Critical safety failures block normal job start and alert Rohit & Udit"
        badge={<StatusBadge status={overallResult} />}
      />

      <OperatorJobNav jobId={job.id} />

      {hasCritical && (
        <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2 text-danger text-[13px]">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            <p>
              <strong>Critical Safety Issue Selected.</strong> Normal work start will be blocked. Submit this inspection and report a breakdown immediately.
            </p>
          </div>
          <Link to={`/operator/jobs/${job.id}/execute?step=pause&reason=EQUIPMENT_BREAKDOWN`}>
            <Button variant="danger" size="sm" icon={Wrench} className="min-h-[44px]">
              Report Breakdown
            </Button>
          </Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-card border border-border bg-card p-card space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Equipment Checklist</h3>
        </div>

        <Select
          label="Assigned Equipment"
          value={activeEqId}
          onChange={(e) => setEquipmentId(e.target.value)}
          options={eqOptions}
          className="min-h-[44px]"
        />

        <div className="space-y-2.5">
          {items.map((item, idx) => (
            <div
              key={item.key}
              className="flex flex-col gap-2 rounded-btn border border-border bg-app-bg/50 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="text-[13px] font-medium text-ink">{item.label}</span>
              <div className="flex flex-wrap gap-1.5">
                {['OK', 'ISSUE', 'CRITICAL', 'NA'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => updateItem(idx, { status: st })}
                    className={`min-h-[40px] rounded-btn border px-3 text-[12px] font-semibold transition-colors ${
                      item.status === st
                        ? st === 'CRITICAL'
                          ? 'border-danger bg-danger text-white'
                          : st === 'ISSUE'
                          ? 'border-warning bg-warning text-white'
                          : st === 'OK'
                          ? 'border-success bg-success text-white'
                          : 'border-primary bg-primary text-white'
                        : 'border-border bg-card text-ink hover:bg-secondary/40'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <Textarea
          label="Inspection Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Document visible damage, leaks, or safety remarks..."
        />

        <Button
          type="submit"
          variant={hasCritical ? 'danger' : 'primary'}
          className="w-full min-h-[48px]"
          loading={inspectMut.isPending}
        >
          {hasCritical ? 'Save Critical Fail Inspection & Alert Team' : 'Save Equipment Inspection'}
        </Button>
      </form>

      {(job.inspections || []).length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-2.5">
          <h3 className="text-[15px] font-semibold text-ink">Recorded Inspections</h3>
          {job.inspections.map((ins) => (
            <div key={ins.id} className="rounded-btn border border-border bg-app-bg p-3 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink">
                  {ins.inspectionCode} · {ins.equipmentCodeSnapshot || ins.equipmentId}
                </span>
                <StatusBadge status={ins.overallResult} />
              </div>
              <p className="text-[12px] text-muted mt-1">{formatDateTimeIST(ins.inspectedAt)}</p>
              {ins.notes && <p className="text-[12px] text-ink mt-1">{ins.notes}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
