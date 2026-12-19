import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wrench, AlertTriangle } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  FileUpload,
  LoadingSkeleton,
  ErrorState,
  ConfirmDialog,
} from '../../components/shared/index.js';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { extractErrorMessage } from '../../utils/format.js';

export default function OperatorJobBreakdownPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const [equipmentId, setEquipmentId] = useState('');
  const [category, setCategory] = useState('BELT_OR_DRIVE');
  const [description, setDescription] = useState('');
  const [currentMeterReading, setCurrentMeterReading] = useState('');
  const [remainingWorkNotes, setRemainingWorkNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const brkMut = useMutation({
    mutationFn: (payload) => operatorApi.reportBreakdown(id, payload),
    onSuccess: () => {
      toast.success('Breakdown reported to Rohit service & Mechanic notified. Job preserved as INTERRUPTED.');
      setConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
      navigate(`/operator/jobs/${id}/execute`);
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

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Report Breakdown: ${job.jobNumber}`}
        subtitle="Preserves completed work, interrupts job, and alerts Mechanic & Fleet Manager"
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card flex items-start gap-2.5 text-[13px] text-ink">
        <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
        <p>
          Reporting a breakdown submits to Rohit&apos;s Breakdown Management service and moves this job to <strong>INTERRUPTED</strong> while keeping your completed acreage, meter readings, and photos safe. Operators cannot mark equipment repaired.
        </p>
      </div>

      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <Wrench className="h-5 w-5 text-danger" />
          <h3 className="text-[16px] font-semibold text-ink">Machine Breakdown Details</h3>
        </div>

        <Select label="Affected Equipment" value={activeEqId} onChange={(e) => setEquipmentId(e.target.value)} options={eqOptions} className="min-h-[44px]" />

        <Select
          label="Breakdown Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          options={[
            { value: 'BELT_OR_DRIVE', label: 'Belt / Drive Failure' },
            { value: 'HYDRAULIC_LEAK', label: 'Hydraulic Leak / Hose' },
            { value: 'ENGINE_ISSUE', label: 'Engine / Overheating' },
            { value: 'TYRE_OR_AXLE', label: 'Tyre / Axle' },
            { value: 'ATTACHMENT_DAMAGE', label: 'Attachment / Blade Damage' },
            { value: 'OTHER', label: 'Other' },
          ]}
          className="min-h-[44px]"
        />

        <Input
          label="Current Engine Meter Reading (hrs)"
          type="number"
          inputMode="decimal"
          step="0.1"
          min="0"
          value={currentMeterReading}
          onChange={(e) => setCurrentMeterReading(e.target.value)}
          className="min-h-[44px]"
        />

        <Textarea
          label="Breakdown Description"
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe what failed (e.g., Main harvester belt snapped mid-field)..."
        />

        <Textarea
          label="Remaining Work Notes (for replacement/resumed segment)"
          value={remainingWorkNotes}
          onChange={(e) => setRemainingWorkNotes(e.target.value)}
          placeholder="e.g., 1.5 acres left on east plot..."
        />

        <FileUpload
          label="Breakdown Photo (Optional)"
          onFileSelect={async (file) => {
            try {
              const photo = await operatorApi.uploadPhoto(id, file, { category: 'BREAKDOWN_PROOF', caption: 'Breakdown photo' });
              setPhotoUrl(photo.fileUrl);
              toast.success('Breakdown photo uploaded');
            } catch (err) {
              toast.error(extractErrorMessage(err));
            }
          }}
        />

        <Button
          variant="danger"
          className="w-full min-h-[48px]"
          icon={Wrench}
          disabled={!description.trim()}
          onClick={() => setConfirmOpen(true)}
        >
          Report Breakdown & Interrupt Job
        </Button>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() =>
          brkMut.mutate({
            equipmentId: activeEqId,
            equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
            equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
            category,
            description,
            currentMeterReading: currentMeterReading === '' ? null : currentMeterReading,
            photoUrl: photoUrl || null,
            remainingWorkNotes: remainingWorkNotes || null,
          })
        }
        title="Confirm Machine Breakdown Report?"
        description="This will notify the Mechanic & Fleet Manager and mark the job INTERRUPTED while preserving recorded progress."
        confirmLabel="Submit Breakdown"
        tone="danger"
        loading={brkMut.isPending}
      />
    </div>
  );
}
