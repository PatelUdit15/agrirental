import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wrench, AlertTriangle, Cloud, HardDrive, Camera, RefreshCw, Fuel, CheckCircle2 } from 'lucide-react';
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
import { MediaPreview } from '../../modules/operator/components/MediaPreview.jsx';
import { extractErrorMessage, formatDateTimeIST, formatINRPrecise, humanizeEnum } from '../../utils/format.js';

export default function OperatorJobBreakdownPage({ embedded = false, forcedTab = null } = {}) {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();

  const activeSection = forcedTab || (searchParams.get('tab') === 'fuel' ? 'fuel' : 'breakdown');
  const setActiveSection = (tab) => {
    setSearchParams(tab === 'fuel' ? { tab: 'fuel' } : {}, { replace: true });
  };

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const { data: mediaStatus } = useQuery({
    queryKey: ['operator', 'media-status'],
    queryFn: operatorApi.getMediaStatus,
  });

  const [equipmentId, setEquipmentId] = useState('');
  const [category, setCategory] = useState('BELT_OR_DRIVE');
  const [severity, setSeverity] = useState('CRITICAL');
  const [description, setDescription] = useState('');
  const [currentMeterReading, setCurrentMeterReading] = useState('');
  const [completedAcresBeforeBreak, setCompletedAcresBeforeBreak] = useState('');
  const [locationText, setLocationText] = useState('');
  const [remainingWorkNotes, setRemainingWorkNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoProvider, setPhotoProvider] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [localPreviewName, setLocalPreviewName] = useState('');
  const [failedFile, setFailedFile] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Fuel refill state
  const [liters, setLiters] = useState('');
  const [pricePerLiter, setPricePerLiter] = useState('95');
  const [fuelEngineReading, setFuelEngineReading] = useState('');
  const [fuelStation, setFuelStation] = useState('');
  const [receiptReference, setReceiptReference] = useState('');
  const [fuelNotes, setFuelNotes] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState('');
  const [receiptName, setReceiptName] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [fuelSubmitKey, setFuelSubmitKey] = useState(() => `fuel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const [submittedFuelResult, setSubmittedFuelResult] = useState(null);

  useEffect(() => {
    return () => {
      if (receiptPreviewUrl && receiptPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(receiptPreviewUrl);
      }
    };
  }, [receiptPreviewUrl]);

  // Clean up object URL on unmount / change
  useEffect(() => {
    return () => {
      if (localPreviewUrl && localPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  const brkMut = useMutation({
    mutationFn: (payload) => operatorApi.reportBreakdown(id, payload),
    onSuccess: (res) => {
      toast.success(
        `Breakdown reported (${res?.adapterRes?.breakdownCode || res?.adapterRes?.adapterMode}). Mechanic notified & job interrupted safely.`
      );
      setConfirmOpen(false);
      setDescription('');
      setCurrentMeterReading('');
      setCompletedAcresBeforeBreak('');
      setLocationText('');
      setRemainingWorkNotes('');
      setPhotoUrl('');
      setLocalPreviewUrl('');
      setLocalPreviewName('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const fuelMut = useMutation({
    mutationFn: (payload) => operatorApi.submitFuel(id, payload, fuelSubmitKey),
    onSuccess: (res) => {
      setSubmittedFuelResult(res);
      toast.success(res.deduplicated ? res.message : 'Diesel entry submitted to Rohit fuel service');
      if (!res.deduplicated) {
        setLiters('');
        setReceiptReference('');
        setFuelNotes('');
        setReceiptUrl('');
        setReceiptPreviewUrl('');
        setReceiptName('');
        setFuelSubmitKey(`fuel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      }
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const handlePhotoUpload = async (file) => {
    if (localPreviewUrl && localPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    const preview = URL.createObjectURL(file);
    setLocalPreviewUrl(preview);
    setLocalPreviewName(file.name);
    setFailedFile(null);
    setUploadingPhoto(true);
    setUploadProgress(0);

    try {
      const photo = await operatorApi.uploadPhoto(id, file, {
        category: 'BREAKDOWN_PROOF',
        caption: 'Breakdown photo',
        equipmentId: activeEqId || '',
        onProgress: setUploadProgress,
      });
      setPhotoUrl(photo.fileUrl);
      setPhotoProvider(photo.storageProvider || '');
      toast.success(
        photo.storageProvider === 'CLOUDINARY'
          ? 'Breakdown photo uploaded to Cloudinary'
          : 'Breakdown photo saved locally (add Cloudinary keys in backend/.env for cloud upload)'
      );
      queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
    } catch (err) {
      setFailedFile(file);
      toast.error(extractErrorMessage(err, 'Photo upload failed. Click Retry.'));
    } finally {
      setUploadingPhoto(false);
    }
  };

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
  const liveBreakdowns = job.breakdowns || [];
  const breakdownPhotos = (job.photos || []).filter((p) => p.category === 'BREAKDOWN_PROOF');
  const liveFuelLogs = job.fuelLogs || [];
  const computedFuelTotal = Number(liters || 0) * Number(pricePerLiter || 0);

  const handleFuelSubmit = (e) => {
    e.preventDefault();
    fuelMut.mutate({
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
      notes: fuelNotes || null,
      idempotencyKey: fuelSubmitKey,
    });
  };

  return (
    <div className="space-y-4">
      {!embedded && (
        <>
          <PageHeader
            title={`Breakdown & Fuel: ${job.jobNumber}`}
            subtitle="Emergency breakdown reports and diesel refill logs in one place"
            badge={<StatusBadge status={job.status} />}
          />

          <OperatorJobNav jobId={job.id} />

          {/* Section Switcher: Breakdown vs Fuel Refill */}
          <div className="inline-flex w-full rounded-btn border border-border bg-card p-1 sm:w-auto">
            <button
              type="button"
              onClick={() => setActiveSection('breakdown')}
              className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-btn px-4 text-[13px] font-medium transition-colors sm:flex-initial ${
                activeSection === 'breakdown'
                  ? 'bg-primary text-white'
                  : 'text-ink hover:bg-secondary/50'
              }`}
            >
              <Wrench className="h-4 w-4" />
              <span>Breakdown ({liveBreakdowns.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('fuel')}
              className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-btn px-4 text-[13px] font-medium transition-colors sm:flex-initial ${
                activeSection === 'fuel'
                  ? 'bg-primary text-white'
                  : 'text-ink hover:bg-secondary/50'
              }`}
            >
              <Fuel className="h-4 w-4" />
              <span>Fuel Refill ({liveFuelLogs.length})</span>
            </button>
          </div>
        </>
      )}

      {/* Storage Provider Status Indicator */}
      {mediaStatus && (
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
                <strong>Cloudinary active:</strong> Uploaded photos go directly to cloud folder <code>{mediaStatus.folder}</code>.
              </span>
            </>
          ) : (
            <>
              <HardDrive className="h-4 w-4 shrink-0" />
              <span>
                <strong>Cloudinary not configured:</strong> Add <code>CLOUDINARY_URL</code> (format: <code>cloudinary://api_key:api_secret@cloud_name</code>) in <code>backend/.env</code> and restart the backend to enable uploads.
              </span>
            </>
          )}
        </div>
      )}

      {activeSection === 'breakdown' ? (
        <>
      <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card flex items-start gap-2.5 text-[13px] text-ink">
        <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
        <p>
          Reporting a breakdown submits directly to Rohit&apos;s Breakdown &amp; Repair service, blocks the equipment in scheduling, alerts the Mechanic team in Hindi, and sets this job to <strong>INTERRUPTED</strong> while preserving completed acreage and engine-hour readings.
        </p>
      </div>

      {/* Live Repair Status & Full Breakdown Details */}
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
              <div key={b.id} className="rounded-btn border border-danger/25 bg-[#fef2f2]/50 p-4 text-[13px] space-y-3">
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
                    <dd className="font-medium text-ink">{humanizeEnum(b.breakdownCategory || 'OTHER')}</dd>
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
                    <dd className="font-medium text-ink">{b.assignedMechanicName || 'Pending assignment'}</dd>
                  </div>
                  {b.repairTask && (
                    <>
                      <div>
                        <dt className="text-[11px] text-muted">Repair Code</dt>
                        <dd className="font-medium text-ink">{b.repairTask.repairCode}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-muted">Repair Status</dt>
                        <dd className="font-medium text-ink">{humanizeEnum(b.repairTask.status)}</dd>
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
                    <span className="text-[11px] font-semibold uppercase text-muted">Description</span>
                    <p className="text-ink whitespace-pre-line">{b.description}</p>
                  </div>
                  {job.remainingWorkNotes && (
                    <div className="border-t border-border pt-1.5">
                      <span className="text-[11px] font-semibold uppercase text-muted">Remaining Work Notes</span>
                      <p className="text-ink whitespace-pre-line">{job.remainingWorkNotes}</p>
                    </div>
                  )}
                  {b.repairTask?.resolutionNotes && (
                    <div className="border-t border-border pt-1.5">
                      <span className="text-[11px] font-semibold uppercase text-muted">Repair Resolution Notes</span>
                      <p className="text-ink whitespace-pre-line">{b.repairTask.resolutionNotes}</p>
                    </div>
                  )}
                </div>

                {(b.photoUrls || []).length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold uppercase text-muted">Attached Breakdown Photos</p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {b.photoUrls.map((url, idx) => (
                        <MediaPreview key={idx} url={url} fileName={`${b.breakdownCode}-photo-${idx + 1}.jpg`} className="h-32 w-full object-cover" />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Fallback Interruption Summary if job is INTERRUPTED without a linked live breakdown row */}
      {liveBreakdowns.length === 0 && job.status === 'INTERRUPTED' && (
        <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card text-[13px] space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-danger">Job Interruption Details</h3>
            <StatusBadge status="INTERRUPTED" />
          </div>
          {job.interruptedAt && <p className="text-[12px] text-muted">Interrupted At: {formatDateTimeIST(job.interruptedAt)}</p>}
          {job.interruptionReason && <p className="text-ink"><strong>Reason:</strong> {job.interruptionReason}</p>}
          {job.remainingWorkNotes && <p className="text-ink"><strong>Remaining Work Notes:</strong> {job.remainingWorkNotes}</p>}
        </div>
      )}

      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <Wrench className="h-5 w-5 text-danger" />
          <h3 className="text-[16px] font-semibold text-ink">Report Machine Breakdown</h3>
        </div>

        <Select label="Affected Equipment" value={activeEqId} onChange={(e) => setEquipmentId(e.target.value)} options={eqOptions} className="min-h-[44px]" />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
          <Select
            label="Severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            options={[
              { value: 'LOW', label: 'Low' },
              { value: 'MEDIUM', label: 'Medium' },
              { value: 'HIGH', label: 'High' },
              { value: 'CRITICAL', label: 'Critical (Unsafe to Continue)' },
            ]}
            className="min-h-[44px]"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
          <Input
            label="Completed Acres Before Breakdown"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={completedAcresBeforeBreak}
            onChange={(e) => setCompletedAcresBeforeBreak(e.target.value)}
            placeholder="e.g. 2.0"
            className="min-h-[44px]"
          />
        </div>

        <Input
          label="Field Location Reference"
          value={locationText}
          onChange={(e) => setLocationText(e.target.value)}
          placeholder={`${job.villageNameSnapshot} — ${job.fieldNameSnapshot}`}
          className="min-h-[44px]"
        />

        <Textarea
          label="Breakdown Description"
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="e.g., Main combine harvester belt snapped mid-field..."
        />

        <Textarea
          label="Remaining Work Notes (for replacement machine segment)"
          value={remainingWorkNotes}
          onChange={(e) => setRemainingWorkNotes(e.target.value)}
          placeholder="e.g., 3 acres remaining on east plot..."
        />

        <FileUpload
          label="Breakdown Photo (Optional)"
          accept=".png,.jpg,.jpeg,.webp,.pdf"
          uploading={uploadingPhoto}
          onFileSelect={handlePhotoUpload}
          helperText="PNG, JPG, WEBP or PDF up to 5 MB — instant preview shown below"
        />

        {/* Instant Preview While Uploading / After Upload */}
        {(localPreviewUrl || photoUrl) && (
          <div className="rounded-btn border border-border bg-app-bg p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-semibold text-ink truncate">
                {uploadingPhoto ? `Uploading: ${localPreviewName}` : `Selected Breakdown Photo: ${localPreviewName || 'uploaded'}`}
              </span>
              {photoProvider && (
                <StatusBadge
                  status={photoProvider === 'CLOUDINARY' ? 'LIVE' : 'SIMULATED'}
                  label={photoProvider === 'CLOUDINARY' ? 'Cloudinary' : 'Local Fallback'}
                />
              )}
            </div>

            {uploadingPhoto && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-muted">
                  <span>Uploading media...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              </div>
            )}

            <MediaPreview
              url={localPreviewUrl || photoUrl}
              fileName={localPreviewName || 'breakdown-photo'}
              className="h-48 w-full object-cover"
            />

            {failedFile && (
              <Button
                variant="outline"
                size="sm"
                icon={RefreshCw}
                onClick={() => handlePhotoUpload(failedFile)}
                className="min-h-[40px]"
              >
                Retry Upload ({failedFile.name})
              </Button>
            )}
          </div>
        )}

        <Button
          variant="danger"
          className="w-full min-h-[48px]"
          icon={Wrench}
          disabled={!description.trim() || uploadingPhoto}
          onClick={() => setConfirmOpen(true)}
        >
          Report Breakdown &amp; Interrupt Job
        </Button>
      </div>

      {/* Saved Breakdown Photos Gallery (click any photo to enlarge) */}
      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <Camera className="h-5 w-5 text-primary" />
          <h3 className="text-[15px] font-semibold text-ink">
            Uploaded Breakdown Media ({breakdownPhotos.length})
          </h3>
        </div>
        {breakdownPhotos.length === 0 ? (
          <p className="text-[13px] text-muted">No breakdown photos uploaded for this job yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {breakdownPhotos.map((p) => {
              const isCloud = p.fileUrl?.startsWith('http');
              return (
                <div key={p.id} className="rounded-btn border border-border bg-app-bg p-2.5 text-[12px] space-y-2">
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
        )}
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
            severity,
            description,
            currentMeterReading: currentMeterReading === '' ? null : currentMeterReading,
            completedAcresBeforeBreak: completedAcresBeforeBreak === '' ? null : completedAcresBeforeBreak,
            locationText: locationText || undefined,
            photoUrl: photoUrl || null,
            remainingWorkNotes: remainingWorkNotes || null,
          })
        }
        title="Confirm Machine Breakdown Report?"
        description="Marks the job INTERRUPTED, preserves partial acreage & meters, blocks the machine in Rohit's fleet, and alerts the Mechanic."
        confirmLabel="Submit Breakdown"
        tone="danger"
        loading={brkMut.isPending}
      />
        </>
      ) : (
        <>
          <form onSubmit={handleFuelSubmit} className="rounded-card border border-border bg-card p-card space-y-3">
            <div className="flex items-center gap-2">
              <Fuel className="h-5 w-5 text-primary" />
              <h3 className="text-[16px] font-semibold text-ink">Diesel Refill Form</h3>
            </div>

            <Select
              label="Equipment"
              value={activeEqId}
              onChange={(e) => setEquipmentId(e.target.value)}
              options={eqOptions}
              className="min-h-[44px]"
            />

            <div className="grid grid-cols-2 gap-3">
              <Input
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

            <div className="rounded-btn border border-border bg-app-bg p-3 flex items-center justify-between text-[14px]">
              <span className="text-muted">Preview Total (Backend recalculates authoritatively)</span>
              <strong className="text-ink">{formatINRPrecise(computedFuelTotal)}</strong>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Fuel Station (Optional)"
                value={fuelStation}
                onChange={(e) => setFuelStation(e.target.value)}
                placeholder="e.g., HP Pump, Sanwer Road"
                className="min-h-[44px]"
              />
              <Input
                label="Receipt Reference # (Optional)"
                value={receiptReference}
                onChange={(e) => setReceiptReference(e.target.value)}
                placeholder="Prevents duplicate billing"
                className="min-h-[44px]"
              />
            </div>

            <Input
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
              uploading={uploadingReceipt}
              onFileSelect={async (file) => {
                if (receiptPreviewUrl && receiptPreviewUrl.startsWith('blob:')) {
                  URL.revokeObjectURL(receiptPreviewUrl);
                }
                setReceiptPreviewUrl(URL.createObjectURL(file));
                setReceiptName(file.name);
                setUploadingReceipt(true);
                try {
                  const photo = await operatorApi.uploadPhoto(id, file, {
                    category: 'OTHER',
                    caption: 'Fuel Receipt',
                    equipmentId: activeEqId || '',
                  });
                  setReceiptUrl(photo.fileUrl);
                  toast.success('Receipt uploaded to Cloudinary');
                } catch (err) {
                  toast.error(extractErrorMessage(err));
                } finally {
                  setUploadingReceipt(false);
                }
              }}
            />

            {(receiptPreviewUrl || receiptUrl) && (
              <div className="rounded-btn border border-border bg-app-bg p-2.5 space-y-1.5">
                <p className="text-[12px] font-medium text-ink truncate">
                  {uploadingReceipt ? `Uploading: ${receiptName}` : `Attached Receipt: ${receiptName || 'receipt'}`}
                </p>
                <MediaPreview url={receiptPreviewUrl || receiptUrl} fileName={receiptName || 'fuel-receipt'} className="h-40 w-full object-cover" />
              </div>
            )}

            <Textarea
              label="Notes"
              value={fuelNotes}
              onChange={(e) => setFuelNotes(e.target.value)}
              placeholder="Remarks..."
            />

            <Button type="submit" variant="primary" className="w-full min-h-[48px]" loading={fuelMut.isPending} disabled={uploadingReceipt}>
              Submit Fuel Entry
            </Button>
          </form>

          {submittedFuelResult && (
            <div className="rounded-card border border-success/30 bg-[#f0fdf4] p-card text-[13px] space-y-1">
              <div className="flex items-center gap-2 text-success font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                <span>{submittedFuelResult.adapterMode} {submittedFuelResult.fuelLogCode ? `· ${submittedFuelResult.fuelLogCode}` : ''}</span>
              </div>
              <p className="text-ink">
                {submittedFuelResult.liters} L @ ₹{submittedFuelResult.pricePerLiter} = <strong>₹{submittedFuelResult.totalCost}</strong>
              </p>
              <p className="text-muted">{submittedFuelResult.message}</p>
            </div>
          )}

          <div className="rounded-card border border-border bg-card p-card space-y-2.5">
            <h3 className="text-[15px] font-semibold text-ink">Fuel Submissions on This Job ({liveFuelLogs.length})</h3>
            {liveFuelLogs.length === 0 ? (
              <p className="text-[13px] text-muted">No live fuel logs linked to this job yet.</p>
            ) : (
              <div className="space-y-2">
                {liveFuelLogs.map((fl) => (
                  <div key={fl.id} className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-ink">{fl.fuelLogCode} · {fl.equipment?.equipmentCode}</p>
                        <p className="text-[12px] text-muted">
                          {fl.litres} L @ ₹{fl.unitPrice} = <strong>{formatINRPrecise(fl.totalCost)}</strong> · {formatDateTimeIST(fl.filledAt)}
                        </p>
                        {fl.fuelStation && <p className="text-[12px] text-muted">Station: {fl.fuelStation}</p>}
                      </div>
                      <StatusBadge status={fl.approvalStatus} />
                    </div>
                    {fl.receiptUrl && (
                      <div className="max-w-xs">
                        <MediaPreview url={fl.receiptUrl} fileName={`${fl.fuelLogCode}-receipt`} className="h-28 w-full object-cover" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
