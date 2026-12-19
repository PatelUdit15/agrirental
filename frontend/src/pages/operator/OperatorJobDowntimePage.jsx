import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  CheckCircle2,
  XCircle,
  Wrench,
  Fuel,
  Cloud,
  HardDrive,
  Camera,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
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
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { MediaPreview } from '../../modules/operator/components/MediaPreview.jsx';
import {
  extractErrorMessage,
  formatDateTimeIST,
  formatINRPrecise,
  humanizeEnum,
} from '../../utils/format.js';

const REASONS = [
  { value: 'STUCK_IN_SOIL', label: 'Machine Stuck in Soil' },
  { value: 'EQUIPMENT_BREAKDOWN', label: 'Equipment Breakdown' },
  { value: 'RAIN', label: 'Rain / Wet Field' },
  { value: 'FARMER_DELAY', label: 'Farmer Delay' },
  { value: 'FUEL_REFILL', label: 'Fuel Refill' },
  { value: 'OPERATOR_BREAK', label: 'Operator Break' },
  { value: 'FIELD_ACCESS_ISSUE', label: 'Field Access Issue' },
  { value: 'OTHER', label: 'Other' },
];

const BREAKDOWN_CATEGORIES = [
  { value: 'BELT_OR_DRIVE', label: 'Belt / Drive Failure' },
  { value: 'HYDRAULIC_LEAK', label: 'Hydraulic Leak / Hose' },
  { value: 'ENGINE_ISSUE', label: 'Engine / Overheating' },
  { value: 'TYRE_OR_AXLE', label: 'Tyre / Axle' },
  { value: 'ATTACHMENT_DAMAGE', label: 'Attachment / Blade Damage' },
  { value: 'OTHER', label: 'Other' },
];

const SEVERITY_OPTIONS = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'CRITICAL', label: 'Critical (Unsafe to Continue)' },
];

function initialReasonFromTab(tab) {
  if (tab === 'breakdown') return 'EQUIPMENT_BREAKDOWN';
  if (tab === 'fuel') return 'FUEL_REFILL';
  return 'STUCK_IN_SOIL';
}

function nowLocalInputValue() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 16);
}

export default function OperatorJobDowntimePage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  // Shared Downtime form state
  const [startTime, setStartTime] = useState(nowLocalInputValue);
  const [endTime, setEndTime] = useState('');
  const [reason, setReason] = useState(() => initialReasonFromTab(searchParams.get('tab')));
  const [proposedTreatment, setProposedTreatment] = useState('NON_BILLABLE');
  const [engineRunning, setEngineRunning] = useState(true);
  const [notes, setNotes] = useState('');
  const [equipmentId, setEquipmentId] = useState('');

  // Breakdown-specific fields (shown when reason === 'EQUIPMENT_BREAKDOWN')
  const [brkCategory, setBrkCategory] = useState('BELT_OR_DRIVE');
  const [brkSeverity, setBrkSeverity] = useState('CRITICAL');
  const [brkMeterReading, setBrkMeterReading] = useState('');
  const [brkCompletedAcres, setBrkCompletedAcres] = useState('');
  const [brkLocationText, setBrkLocationText] = useState('');
  const [brkDescription, setBrkDescription] = useState('');
  const [brkRemainingNotes, setBrkRemainingNotes] = useState('');
  const [brkPhotoUrl, setBrkPhotoUrl] = useState('');
  const [brkPhotoProvider, setBrkPhotoProvider] = useState('');
  const [brkUploading, setBrkUploading] = useState(false);
  const [brkProgress, setBrkProgress] = useState(0);
  const [brkLocalPreview, setBrkLocalPreview] = useState('');
  const [brkLocalName, setBrkLocalName] = useState('');
  const [brkFailedFile, setBrkFailedFile] = useState(null);
  const [confirmBrkOpen, setConfirmBrkOpen] = useState(false);

  // Fuel-specific fields (shown when reason === 'FUEL_REFILL')
  const [liters, setLiters] = useState('');
  const [pricePerLiter, setPricePerLiter] = useState('95');
  const [fuelEngineReading, setFuelEngineReading] = useState('');
  const [fuelStation, setFuelStation] = useState('');
  const [receiptReference, setReceiptReference] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [receiptUploading, setReceiptUploading] = useState(false);
  const [receiptProgress, setReceiptProgress] = useState(0);
  const [receiptPreview, setReceiptPreview] = useState('');
  const [receiptName, setReceiptName] = useState('');
  const [receiptFailedFile, setReceiptFailedFile] = useState(null);
  const [fuelSubmitKey, setFuelSubmitKey] = useState(
    () => `fuel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  const [submittedFuelResult, setSubmittedFuelResult] = useState(null);

  // Sync reason when URL ?tab=... changes
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'breakdown') setReason('EQUIPMENT_BREAKDOWN');
    else if (tab === 'fuel') setReason('FUEL_REFILL');
  }, [searchParams]);

  // Clean up blob object URLs
  useEffect(() => {
    return () => {
      if (brkLocalPreview && brkLocalPreview.startsWith('blob:')) {
        URL.revokeObjectURL(brkLocalPreview);
      }
    };
  }, [brkLocalPreview]);

  useEffect(() => {
    return () => {
      if (receiptPreview && receiptPreview.startsWith('blob:')) {
        URL.revokeObjectURL(receiptPreview);
      }
    };
  }, [receiptPreview]);

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const { data: mediaStatus } = useQuery({
    queryKey: ['operator', 'media-status'],
    queryFn: operatorApi.getMediaStatus,
  });

  const isBreakdown = reason === 'EQUIPMENT_BREAKDOWN';
  const isFuel = reason === 'FUEL_REFILL';

  const handleReasonChange = (val) => {
    setReason(val);
    if (val === 'EQUIPMENT_BREAKDOWN') {
      setSearchParams({ tab: 'breakdown' }, { replace: true });
    } else if (val === 'FUEL_REFILL') {
      setSearchParams({ tab: 'fuel' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const eqOptions = (job?.resources || [])
    .filter((r) => r.equipmentId)
    .map((r) => ({
      value: r.equipmentId,
      label: `${r.equipmentCodeSnapshot || r.equipmentId} — ${r.equipmentNameSnapshot || r.resourceRole}`,
    }));
  const activeEqId = equipmentId || eqOptions[0]?.value || '';
  const activeEq = (job?.resources || []).find((r) => r.equipmentId === activeEqId);
  const computedFuelTotal = Number(liters || 0) * Number(pricePerLiter || 0);

  const createDowntimeMut = useMutation({
    mutationFn: (payload) => operatorApi.recordDowntime(id, payload),
    onSuccess: () => {
      toast.success('Downtime logged and awaiting manager approval');
      setNotes('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const breakdownSubmitMut = useMutation({
    mutationFn: async () => {
      // 1. Validate & log downtime interval first (prevents stray breakdown on overlapping window)
      const dtNotes = notes || `Breakdown (${brkCategory}, ${brkSeverity}): ${brkDescription}`;
      await operatorApi.recordDowntime(id, {
        equipmentId: activeEqId || null,
        equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
        startTime: new Date(startTime).toISOString(),
        endTime: endTime ? new Date(endTime).toISOString() : null,
        reason: 'EQUIPMENT_BREAKDOWN',
        proposedTreatment,
        engineRunning,
        notes: dtNotes,
        photoUrl: brkPhotoUrl || null,
      });

      // 2. Submit authoritative breakdown report to Rohit & interrupt job safely
      const brkRes = await operatorApi.reportBreakdown(id, {
        equipmentId: activeEqId,
        equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
        equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
        category: brkCategory,
        severity: brkSeverity,
        description: brkDescription,
        currentMeterReading: brkMeterReading === '' ? null : brkMeterReading,
        completedAcresBeforeBreak: brkCompletedAcres === '' ? null : brkCompletedAcres,
        locationText: brkLocationText || undefined,
        photoUrl: brkPhotoUrl || null,
        remainingWorkNotes: brkRemainingNotes || null,
      });
      return brkRes;
    },
    onSuccess: (res) => {
      toast.success(
        `Downtime & breakdown reported (${res?.adapterRes?.breakdownCode || res?.adapterRes?.adapterMode}). Mechanic notified & job interrupted safely.`
      );
      setConfirmBrkOpen(false);
      setNotes('');
      setBrkDescription('');
      setBrkMeterReading('');
      setBrkCompletedAcres('');
      setBrkLocationText('');
      setBrkRemainingNotes('');
      setBrkPhotoUrl('');
      setBrkPhotoProvider('');
      setBrkLocalPreview('');
      setBrkLocalName('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setConfirmBrkOpen(false);
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
  });

  const fuelSubmitMut = useMutation({
    mutationFn: async () => {
      // 1. Record downtime interval for fuel refill
      await operatorApi.recordDowntime(id, {
        equipmentId: activeEqId || null,
        equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
        startTime: new Date(startTime).toISOString(),
        endTime: endTime ? new Date(endTime).toISOString() : null,
        reason: 'FUEL_REFILL',
        proposedTreatment,
        engineRunning,
        notes:
          notes ||
          `Fuel refill: ${liters} L @ ₹${pricePerLiter}/L${fuelStation ? ` (${fuelStation})` : ''}`,
        photoUrl: receiptUrl || null,
      });

      // 2. Submit authoritative fuel log to Rohit's fuel_logs service (idempotent)
      return operatorApi.submitFuel(
        id,
        {
          equipmentId: activeEqId,
          equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
          equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
          liters,
          pricePerLiter,
          totalCost: computedFuelTotal,
          engineReading: fuelEngineReading === '' ? null : fuelEngineReading,
          fuelStation: fuelStation || null,
          receiptReference: receiptReference || null,
          receiptUrl: receiptUrl || null,
          notes: notes || null,
          idempotencyKey: fuelSubmitKey,
        },
        fuelSubmitKey
      );
    },
    onSuccess: (res) => {
      setSubmittedFuelResult(res);
      toast.success(
        res.deduplicated
          ? res.message
          : `Downtime & diesel entry saved (${res.fuelLogCode || res.adapterMode})`
      );
      if (!res.deduplicated) {
        setNotes('');
        setLiters('');
        setFuelEngineReading('');
        setFuelStation('');
        setReceiptReference('');
        setReceiptUrl('');
        setReceiptPreview('');
        setReceiptName('');
        setFuelSubmitKey(`fuel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      }
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
  });

  const approveMut = useMutation({
    mutationFn: ({ downtimeId, approvalStatus }) =>
      operatorApi.approveDowntime(id, downtimeId, { approvalStatus }),
    onSuccess: () => {
      toast.success('Downtime decision saved and hours recalculated');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const handleBreakdownPhotoUpload = async (file) => {
    if (brkLocalPreview && brkLocalPreview.startsWith('blob:')) {
      URL.revokeObjectURL(brkLocalPreview);
    }
    setBrkLocalPreview(URL.createObjectURL(file));
    setBrkLocalName(file.name);
    setBrkFailedFile(null);
    setBrkUploading(true);
    setBrkProgress(0);

    try {
      const photo = await operatorApi.uploadPhoto(id, file, {
        category: 'BREAKDOWN_PROOF',
        caption: 'Breakdown photo',
        equipmentId: activeEqId || '',
        onProgress: setBrkProgress,
      });
      setBrkPhotoUrl(photo.fileUrl);
      setBrkPhotoProvider(photo.storageProvider || 'CLOUDINARY');
      toast.success('Breakdown photo uploaded to Cloudinary');
      queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
    } catch (err) {
      setBrkFailedFile(file);
      toast.error(extractErrorMessage(err, 'Photo upload failed. Click Retry.'));
    } finally {
      setBrkUploading(false);
    }
  };

  const handleReceiptUpload = async (file) => {
    if (receiptPreview && receiptPreview.startsWith('blob:')) {
      URL.revokeObjectURL(receiptPreview);
    }
    setReceiptPreview(URL.createObjectURL(file));
    setReceiptName(file.name);
    setReceiptFailedFile(null);
    setReceiptUploading(true);
    setReceiptProgress(0);

    try {
      const photo = await operatorApi.uploadPhoto(id, file, {
        category: 'OTHER',
        caption: 'Fuel Receipt',
        equipmentId: activeEqId || '',
        onProgress: setReceiptProgress,
      });
      setReceiptUrl(photo.fileUrl);
      toast.success('Fuel receipt uploaded to Cloudinary');
      queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
    } catch (err) {
      setReceiptFailedFile(file);
      toast.error(extractErrorMessage(err, 'Receipt upload failed. Click Retry.'));
    } finally {
      setReceiptUploading(false);
    }
  };

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const canReview = user?.role === 'FLEET_MANAGER' || user?.role === 'SUPER_ADMIN';
  const downtimes = job.downtimes || [];
  const liveBreakdowns = job.breakdowns || [];
  const breakdownPhotos = (job.photos || []).filter((p) => p.category === 'BREAKDOWN_PROOF');
  const liveFuelLogs = job.fuelLogs || [];

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!startTime) {
      toast.error('Downtime start time is required.');
      return;
    }
    if (endTime && new Date(endTime) <= new Date(startTime)) {
      toast.error('Downtime end time must be after start time.');
      return;
    }
    if (isBreakdown) {
      if (['COMPLETED', 'CANCELLED'].includes(job.status)) {
        toast.error('Cannot report a breakdown on a closed job.');
        return;
      }
      if (!activeEqId) {
        toast.error('Select affected equipment.');
        return;
      }
      if (brkDescription.trim().length < 5) {
        toast.error('Breakdown description must be at least 5 characters.');
        return;
      }
      setConfirmBrkOpen(true);
      return;
    }
    if (isFuel) {
      if (!activeEqId) {
        toast.error('Select equipment for fuel refill.');
        return;
      }
      if (!liters || Number(liters) <= 0) {
        toast.error('Enter valid diesel quantity in litres.');
        return;
      }
      if (!pricePerLiter || Number(pricePerLiter) <= 0) {
        toast.error('Enter valid price per litre.');
        return;
      }
      fuelSubmitMut.mutate();
      return;
    }
    createDowntimeMut.mutate({
      equipmentId: activeEqId || null,
      equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
      startTime: new Date(startTime).toISOString(),
      endTime: endTime ? new Date(endTime).toISOString() : null,
      reason,
      proposedTreatment,
      engineRunning,
      notes: notes || undefined,
    });
  };

  const isBusy =
    createDowntimeMut.isPending ||
    breakdownSubmitMut.isPending ||
    fuelSubmitMut.isPending ||
    brkUploading ||
    receiptUploading;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Downtime Management: ${job.jobNumber}`}
        subtitle="Select Equipment Breakdown or Fuel Refill as the reason to reveal full details right inside this form"
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      {/* Cloudinary status banner shown whenever media upload fields are visible */}
      {(isBreakdown || isFuel) && mediaStatus && (
        <div
          className={`flex items-center gap-2 rounded-btn border px-3.5 py-2.5 text-[12px] ${
            mediaStatus.cloudinaryConfigured
              ? 'border-success/30 bg-[#f0fdf4] text-[#166534]'
              : 'border-warning/40 bg-[#fffbeb] text-[#92400e]'
          }`}
        >
          {mediaStatus.cloudinaryConfigured ? (
            <>
              <Cloud className="h-4 w-4 shrink-0" />
              <span>
                <strong>Cloudinary active:</strong> Uploaded photos go directly to cloud folder{' '}
                <code>{mediaStatus.folder}</code>.
              </span>
            </>
          ) : (
            <>
              <HardDrive className="h-4 w-4 shrink-0" />
              <span>
                <strong>Cloudinary not configured:</strong> Add <code>CLOUDINARY_URL</code> (format:{' '}
                <code>cloudinary://api_key:api_secret@cloud_name</code>) in <code>backend/.env</code>{' '}
                and restart the backend to enable uploads.
              </span>
            </>
          )}
        </div>
      )}

      {/* Unified Downtime Form with dynamic Equipment Breakdown & Fuel Refill sections */}
      <form
        onSubmit={handleSubmit}
        className="rounded-card border border-border bg-card p-card space-y-4"
      >
        <div className="flex items-center gap-2">
          {isBreakdown ? (
            <Wrench className="h-5 w-5 text-danger" />
          ) : isFuel ? (
            <Fuel className="h-5 w-5 text-primary" />
          ) : (
            <Clock className="h-5 w-5 text-primary" />
          )}
          <h3 className="text-[16px] font-semibold text-ink">
            {isBreakdown
              ? 'Record Downtime — Equipment Breakdown'
              : isFuel
              ? 'Record Downtime — Fuel Refill'
              : 'Record Downtime Interval'}
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            id="downtime-start"
            name="startTime"
            label="Downtime Start"
            type="datetime-local"
            required
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="min-h-[44px]"
          />
          <Input
            id="downtime-end"
            name="endTime"
            label="Downtime End"
            type="datetime-local"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="min-h-[44px]"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            id="downtime-reason"
            name="reason"
            label="Reason"
            value={reason}
            onChange={(e) => handleReasonChange(e.target.value)}
            options={REASONS}
            className="min-h-[44px]"
          />
          <Select
            id="downtime-treatment"
            name="proposedTreatment"
            label="Proposed Billable Treatment"
            value={proposedTreatment}
            onChange={(e) => setProposedTreatment(e.target.value)}
            options={[
              { value: 'NON_BILLABLE', label: 'Non-Billable (Deduct if engine ran)' },
              { value: 'BILLABLE', label: 'Billable to Farmer' },
              { value: 'PARTIAL', label: 'Partial / Manager Review' },
            ]}
            className="min-h-[44px]"
          />
        </div>

        <label className="flex items-center gap-2.5 rounded-btn border border-border bg-app-bg p-3 text-[13px] text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={engineRunning}
            onChange={(e) => setEngineRunning(e.target.checked)}
            className="h-5 w-5 accent-primary"
          />
          <span>
            Engine was running during this downtime (only deducts from engine meter hours when
            checked, preventing double-deduction)
          </span>
        </label>

        {/* Conditional Section: Equipment Breakdown */}
        {isBreakdown && (
          <div className="rounded-btn border border-danger/30 bg-[#fef2f2]/60 p-4 space-y-3">
            <div className="flex items-start gap-2 text-[13px] text-ink">
              <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
              <p>
                <strong>Equipment Breakdown Details:</strong> Submitting logs this downtime,
                reports the breakdown directly to Rohit&apos;s repair service, blocks the equipment
                in scheduling, alerts the Mechanic team in Hindi, and sets this job to{' '}
                <strong>INTERRUPTED</strong> while preserving completed acreage and engine-hour
                readings.
              </p>
            </div>

            <Select
              id="breakdown-equipment"
              name="breakdownEquipmentId"
              label="Affected Equipment"
              value={activeEqId}
              onChange={(e) => setEquipmentId(e.target.value)}
              options={eqOptions}
              className="min-h-[44px]"
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                id="breakdown-category"
                name="category"
                label="Breakdown Category"
                value={brkCategory}
                onChange={(e) => setBrkCategory(e.target.value)}
                options={BREAKDOWN_CATEGORIES}
                className="min-h-[44px]"
              />
              <Select
                id="breakdown-severity"
                name="severity"
                label="Severity"
                value={brkSeverity}
                onChange={(e) => setBrkSeverity(e.target.value)}
                options={SEVERITY_OPTIONS}
                className="min-h-[44px]"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                id="breakdown-meter"
                name="currentMeterReading"
                label="Current Engine Meter Reading (hrs)"
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0"
                value={brkMeterReading}
                onChange={(e) => setBrkMeterReading(e.target.value)}
                className="min-h-[44px]"
              />
              <Input
                id="breakdown-acres"
                name="completedAcresBeforeBreak"
                label="Completed Acres Before Breakdown"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={brkCompletedAcres}
                onChange={(e) => setBrkCompletedAcres(e.target.value)}
                placeholder="e.g. 2.0"
                className="min-h-[44px]"
              />
            </div>

            <Input
              id="breakdown-location"
              name="locationText"
              label="Field Location Reference"
              value={brkLocationText}
              onChange={(e) => setBrkLocationText(e.target.value)}
              placeholder={`${job.villageNameSnapshot} — ${job.fieldNameSnapshot}`}
              className="min-h-[44px]"
            />

            <Textarea
              id="breakdown-description"
              name="description"
              label="Breakdown Description"
              required
              value={brkDescription}
              onChange={(e) => setBrkDescription(e.target.value)}
              placeholder="e.g., Main combine harvester belt snapped mid-field..."
            />

            <Textarea
              id="breakdown-remaining"
              name="remainingWorkNotes"
              label="Remaining Work Notes (for replacement machine segment)"
              value={brkRemainingNotes}
              onChange={(e) => setBrkRemainingNotes(e.target.value)}
              placeholder="e.g., 3 acres remaining on east plot..."
            />

            <FileUpload
              label="Breakdown Photo (Optional)"
              accept=".png,.jpg,.jpeg,.webp,.pdf"
              uploading={brkUploading}
              onFileSelect={handleBreakdownPhotoUpload}
              helperText="PNG, JPG, WEBP or PDF up to 5 MB — instant preview shown below"
            />

            {(brkLocalPreview || brkPhotoUrl) && (
              <div className="rounded-btn border border-border bg-white p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-ink truncate">
                    {brkUploading
                      ? `Uploading: ${brkLocalName}`
                      : `Selected Breakdown Photo: ${brkLocalName || 'uploaded'}`}
                  </span>
                  {brkPhotoProvider && <StatusBadge status="LIVE" label="Cloudinary" />}
                </div>
                {brkUploading && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-muted">
                      <span>Uploading media...</span>
                      <span>{brkProgress}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${brkProgress}%` }}
                      />
                    </div>
                  </div>
                )}
                <MediaPreview
                  url={brkLocalPreview || brkPhotoUrl}
                  fileName={brkLocalName || 'breakdown-photo'}
                  className="h-48 w-full object-cover"
                />
                {brkFailedFile && (
                  <Button
                    variant="outline"
                    size="sm"
                    icon={RefreshCw}
                    onClick={() => handleBreakdownPhotoUpload(brkFailedFile)}
                    className="min-h-[40px]"
                  >
                    Retry Upload ({brkFailedFile.name})
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Conditional Section: Fuel Refill */}
        {isFuel && (
          <div className="rounded-btn border border-primary/30 bg-secondary/20 p-4 space-y-3">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Fuel className="h-4 w-4 text-primary" />
              <span>Fuel Refill Details</span>
            </div>

            <Select
              id="fuel-equipment"
              name="fuelEquipmentId"
              label="Equipment"
              value={activeEqId}
              onChange={(e) => setEquipmentId(e.target.value)}
              options={eqOptions}
              className="min-h-[44px]"
            />

            <div className="grid grid-cols-2 gap-3">
              <Input
                id="fuel-liters"
                name="liters"
                label="Diesel Quantity (Litres)"
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                required
                value={liters}
                onChange={(e) => setLiters(e.target.value)}
                placeholder="e.g. 25"
                className="min-h-[44px]"
              />
              <Input
                id="fuel-price"
                name="pricePerLiter"
                label="Price per Litre (₹)"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="1"
                required
                value={pricePerLiter}
                onChange={(e) => setPricePerLiter(e.target.value)}
                className="min-h-[44px]"
              />
            </div>

            <div className="rounded-btn border border-border bg-white p-3 flex items-center justify-between text-[14px]">
              <span className="text-muted">Preview Total (Backend recalculates authoritatively)</span>
              <strong className="text-ink">{formatINRPrecise(computedFuelTotal)}</strong>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                id="fuel-station"
                name="fuelStation"
                label="Fuel Station (Optional)"
                value={fuelStation}
                onChange={(e) => setFuelStation(e.target.value)}
                placeholder="e.g., HP Pump, Sanwer Road"
                className="min-h-[44px]"
              />
              <Input
                id="fuel-receipt-ref"
                name="receiptReference"
                label="Receipt Reference # (Optional)"
                value={receiptReference}
                onChange={(e) => setReceiptReference(e.target.value)}
                placeholder="Prevents duplicate billing"
                className="min-h-[44px]"
              />
            </div>

            <Input
              id="fuel-engine-reading"
              name="engineReading"
              label="Current Engine Reading (hrs)"
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              value={fuelEngineReading}
              onChange={(e) => setFuelEngineReading(e.target.value)}
              className="min-h-[44px]"
            />

            <FileUpload
              label="Fuel Receipt Photo (Optional)"
              accept=".png,.jpg,.jpeg,.webp,.pdf"
              uploading={receiptUploading}
              onFileSelect={handleReceiptUpload}
              helperText="PNG, JPG, WEBP or PDF up to 5 MB — uploaded to Cloudinary"
            />

            {(receiptPreview || receiptUrl) && (
              <div className="rounded-btn border border-border bg-white p-3 space-y-2">
                <p className="text-[12px] font-semibold text-ink truncate">
                  {receiptUploading
                    ? `Uploading: ${receiptName}`
                    : `Attached Receipt: ${receiptName || 'receipt'}`}
                </p>
                {receiptUploading && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-muted">
                      <span>Uploading receipt...</span>
                      <span>{receiptProgress}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${receiptProgress}%` }}
                      />
                    </div>
                  </div>
                )}
                <MediaPreview
                  url={receiptPreview || receiptUrl}
                  fileName={receiptName || 'fuel-receipt'}
                  className="h-40 w-full object-cover"
                />
                {receiptFailedFile && (
                  <Button
                    variant="outline"
                    size="sm"
                    icon={RefreshCw}
                    onClick={() => handleReceiptUpload(receiptFailedFile)}
                    className="min-h-[40px]"
                  >
                    Retry Upload ({receiptFailedFile.name})
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        <Textarea
          id="downtime-notes"
          name="notes"
          label="Supporting Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={
            isBreakdown
              ? 'Additional downtime remarks (optional)...'
              : isFuel
              ? 'Fuel refill remarks (optional)...'
              : 'e.g., Tractor stuck in wet black soil for 1 hour...'
          }
        />

        <Button
          type="submit"
          variant={isBreakdown ? 'danger' : 'primary'}
          className="w-full min-h-[48px]"
          icon={isBreakdown ? Wrench : isFuel ? Fuel : Clock}
          loading={
            createDowntimeMut.isPending ||
            breakdownSubmitMut.isPending ||
            fuelSubmitMut.isPending
          }
          disabled={isBusy}
        >
          {isBreakdown
            ? 'Record Downtime & Report Breakdown'
            : isFuel
            ? 'Record Downtime & Submit Fuel Entry'
            : 'Record Downtime'}
        </Button>
      </form>

      {submittedFuelResult && (
        <div className="rounded-card border border-success/30 bg-[#f0fdf4] p-card text-[13px] space-y-1">
          <div className="flex items-center gap-2 text-success font-semibold">
            <CheckCircle2 className="h-4 w-4" />
            <span>
              {submittedFuelResult.adapterMode}{' '}
              {submittedFuelResult.fuelLogCode ? `· ${submittedFuelResult.fuelLogCode}` : ''}
            </span>
          </div>
          <p className="text-ink">
            {submittedFuelResult.liters} L @ ₹{submittedFuelResult.pricePerLiter} ={' '}
            <strong>₹{submittedFuelResult.totalCost}</strong>
          </p>
          <p className="text-muted">{submittedFuelResult.message}</p>
        </div>
      )}

      {/* Logged Downtimes */}
      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <h3 className="text-[15px] font-semibold text-ink">
          Logged Downtimes ({downtimes.length})
        </h3>
        {downtimes.length === 0 ? (
          <p className="text-[13px] text-muted">No downtime intervals recorded on this job.</p>
        ) : (
          <div className="space-y-2.5">
            {downtimes.map((dt) => (
              <div
                key={dt.id}
                className="rounded-btn border border-border bg-app-bg/50 p-3.5 text-[13px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{humanizeEnum(dt.reason)}</span>
                  <StatusBadge status={dt.approvalStatus} />
                </div>
                <p className="mt-1 text-muted">
                  {formatDateTimeIST(dt.startTime)} →{' '}
                  {dt.endTime ? formatDateTimeIST(dt.endTime) : 'Ongoing'} ({dt.durationHours} hrs)
                </p>
                <p className="mt-1 text-[12px] text-ink">
                  Treatment: <strong>{humanizeEnum(dt.proposedTreatment)}</strong> · Engine Running:{' '}
                  <strong>{dt.engineRunning ? 'Yes' : 'No'}</strong>
                </p>
                {dt.notes && <p className="mt-1 text-[12px] text-muted">{dt.notes}</p>}
                {canReview && dt.approvalStatus === 'PENDING' && (
                  <div className="mt-2.5 flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      icon={CheckCircle2}
                      onClick={() =>
                        approveMut.mutate({ downtimeId: dt.id, approvalStatus: 'APPROVED' })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      icon={XCircle}
                      onClick={() =>
                        approveMut.mutate({ downtimeId: dt.id, approvalStatus: 'REJECTED' })
                      }
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reported Breakdown Details (always visible when breakdowns exist) */}
      {liveBreakdowns.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-3">
          <h3 className="text-[16px] font-semibold text-ink">
            Reported Breakdown Details ({liveBreakdowns.length})
          </h3>
          {liveBreakdowns.map((b) => {
            const latestSeg = (job.segments || []).find((s) => s.status === 'INTERRUPTED');
            const preservedAcres =
              latestSeg?.completedAcres && Number(latestSeg.completedAcres) > 0
                ? latestSeg.completedAcres
                : job.areaMeasurements?.[0]?.actualAreaAcres ?? null;

            return (
              <div
                key={b.id}
                className="rounded-btn border border-danger/25 bg-[#fef2f2]/50 p-4 text-[13px] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-danger/15 pb-2">
                  <div>
                    <p className="text-[15px] font-semibold text-ink">
                      {b.breakdownCode} · {b.equipment?.equipmentCode}
                      {b.equipment?.name ? ` — ${b.equipment.name}` : ''}
                    </p>
                    <p className="text-[12px] text-muted">
                      Reported: {formatDateTimeIST(b.reportedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={b.severity} />
                    <StatusBadge status={b.equipment?.condition || 'BREAKDOWN'} />
                    {b.repairTask && <StatusBadge status={b.repairTask.status} />}
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-[11px] text-muted">Category</dt>
                    <dd className="font-medium text-ink">
                      {humanizeEnum(b.breakdownCategory || 'OTHER')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Severity</dt>
                    <dd className="font-medium text-ink">{b.severity}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Meter Reading at Break</dt>
                    <dd className="font-medium text-ink">
                      {b.meterReadingAtBreak != null ? `${b.meterReadingAtBreak} hrs` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Completed Acres Preserved</dt>
                    <dd className="font-medium text-ink">
                      {preservedAcres != null ? `${preservedAcres} acres` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Field Location</dt>
                    <dd className="font-medium text-ink">{b.locationText || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Assigned Mechanic</dt>
                    <dd className="font-medium text-ink">
                      {b.assignedMechanicName || 'Pending assignment'}
                    </dd>
                  </div>
                  {b.repairTask && (
                    <>
                      <div>
                        <dt className="text-[11px] text-muted">Repair Code</dt>
                        <dd className="font-medium text-ink">{b.repairTask.repairCode}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-muted">Repair Status</dt>
                        <dd className="font-medium text-ink">
                          {humanizeEnum(b.repairTask.status)}
                        </dd>
                      </div>
                      {b.estimatedRepairHours != null && (
                        <div>
                          <dt className="text-[11px] text-muted">Est. Repair Hours</dt>
                          <dd className="font-medium text-ink">{b.estimatedRepairHours} hrs</dd>
                        </div>
                      )}
                    </>
                  )}
                </dl>

                <div className="rounded-btn border border-border bg-white p-3 space-y-1.5">
                  <div>
                    <span className="text-[11px] font-semibold uppercase text-muted">
                      Description
                    </span>
                    <p className="text-ink whitespace-pre-line">{b.description}</p>
                  </div>
                  {job.remainingWorkNotes && (
                    <div className="border-t border-border pt-1.5">
                      <span className="text-[11px] font-semibold uppercase text-muted">
                        Remaining Work Notes
                      </span>
                      <p className="text-ink whitespace-pre-line">{job.remainingWorkNotes}</p>
                    </div>
                  )}
                  {b.repairTask?.resolutionNotes && (
                    <div className="border-t border-border pt-1.5">
                      <span className="text-[11px] font-semibold uppercase text-muted">
                        Repair Resolution Notes
                      </span>
                      <p className="text-ink whitespace-pre-line">
                        {b.repairTask.resolutionNotes}
                      </p>
                    </div>
                  )}
                </div>

                {(b.photoUrls || []).length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold uppercase text-muted">
                      Attached Breakdown Photos
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {b.photoUrls.map((url, idx) => (
                        <MediaPreview
                          key={idx}
                          url={url}
                          fileName={`${b.breakdownCode}-photo-${idx + 1}.jpg`}
                          className="h-32 w-full object-cover"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Uploaded Breakdown Media Gallery */}
      {breakdownPhotos.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-3">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">
              Uploaded Breakdown Media ({breakdownPhotos.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {breakdownPhotos.map((p) => {
              const isCloud = p.fileUrl?.startsWith('http');
              return (
                <div
                  key={p.id}
                  className="rounded-btn border border-border bg-app-bg p-2.5 text-[12px] space-y-2"
                >
                  <MediaPreview
                    url={p.fileUrl}
                    fileName={p.fileName}
                    mimeType={p.mimeType}
                    className="h-40 w-full object-cover"
                  />
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-ink truncate">{p.fileName}</p>
                      <StatusBadge
                        status={isCloud ? 'LIVE' : 'SIMULATED'}
                        label={isCloud ? 'Cloud' : 'Local'}
                      />
                    </div>
                    <p className="text-muted">{formatDateTimeIST(p.uploadedAt)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Fuel Submissions History */}
      {liveFuelLogs.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-2.5">
          <div className="flex items-center gap-2">
            <Fuel className="h-5 w-5 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">
              Fuel Submissions on This Job ({liveFuelLogs.length})
            </h3>
          </div>
          <div className="space-y-2">
            {liveFuelLogs.map((fl) => (
              <div
                key={fl.id}
                className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">
                      {fl.fuelLogCode} · {fl.equipment?.equipmentCode}
                    </p>
                    <p className="text-[12px] text-muted">
                      {fl.litres} L @ ₹{fl.unitPrice} ={' '}
                      <strong>{formatINRPrecise(fl.totalCost)}</strong> ·{' '}
                      {formatDateTimeIST(fl.filledAt)}
                    </p>
                    {fl.fuelStation && (
                      <p className="text-[12px] text-muted">Station: {fl.fuelStation}</p>
                    )}
                    {fl.receiptReference && (
                      <p className="text-[12px] text-muted">Ref: {fl.receiptReference}</p>
                    )}
                  </div>
                  <StatusBadge status={fl.approvalStatus} />
                </div>
                {fl.receiptUrl && (
                  <div className="max-w-xs">
                    <MediaPreview
                      url={fl.receiptUrl}
                      fileName={`${fl.fuelLogCode}-receipt`}
                      className="h-28 w-full object-cover"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmBrkOpen}
        onClose={() => setConfirmBrkOpen(false)}
        onConfirm={() => breakdownSubmitMut.mutate()}
        title="Confirm Downtime & Machine Breakdown Report?"
        description="Logs this downtime interval, marks the job INTERRUPTED, preserves partial acreage & meters, blocks the machine in Rohit's fleet, and alerts the Mechanic."
        confirmLabel="Submit Downtime & Breakdown"
        tone="danger"
        loading={breakdownSubmitMut.isPending}
      />
    </div>
  );
}
