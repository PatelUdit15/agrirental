import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Navigation,
  MapPin,
  Play,
  Pause,
  RotateCcw,
  CheckCircle2,
  ClipboardCheck,
  ShieldAlert,
  ShieldCheck,
  Gauge,
  Ruler,
  Wrench,
  Fuel,
  Clock,
  Phone,
  AlertTriangle,
  Cloud,
  HardDrive,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Tractor,
} from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  LoadingSkeleton,
  ErrorState,
  ConfirmDialog,
} from '../../components/shared/index.js';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { StepPhotoUploader } from '../../modules/operator/components/StepPhotoUploader.jsx';
import { ExecuteRecordsSection } from '../../modules/operator/components/ExecuteRecordsSection.jsx';
import { MediaPreview } from '../../modules/operator/components/MediaPreview.jsx';
import {
  extractErrorMessage,
  formatDateTimeIST,
  formatINRPrecise,
  humanizeEnum,
} from '../../utils/format.js';

const PAUSE_REASONS = [
  { value: 'STUCK_IN_SOIL', label: 'Machine Stuck in Wet Soil' },
  { value: 'EQUIPMENT_BREAKDOWN', label: 'Equipment Breakdown' },
  { value: 'RAIN', label: 'Rain / Wet Field' },
  { value: 'FUEL_REFILL', label: 'Fuel Shortage / Refill' },
  { value: 'FARMER_DELAY', label: 'Farmer-Requested Pause' },
  { value: 'FIELD_ACCESS_ISSUE', label: 'Field Access Issue' },
  { value: 'OPERATOR_BREAK', label: 'Operator Break' },
  { value: 'OTHER', label: 'Other Reason' },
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

const STEPS = [
  { key: 'dispatch', num: 1, label: 'Dispatch' },
  { key: 'arrived', num: 2, label: 'Arrived' },
  { key: 'start', num: 3, label: 'Start Work' },
  { key: 'pause', num: 4, label: 'Pause / Log' },
  { key: 'resume', num: 5, label: 'Resume' },
  { key: 'finish', num: 6, label: 'Finish Work' },
];

function nowLocalInputValue() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 16);
}

function getDefaultStep(status, queryStep) {
  if (status === 'ASSIGNED') return 'dispatch';
  if (status === 'DISPATCHED') return 'arrived';
  if (status === 'ARRIVED') return 'start';
  if (status === 'IN_PROGRESS') return queryStep === 'pause' ? 'pause' : 'finish';
  if (status === 'PAUSED' || status === 'INTERRUPTED') return 'resume';
  return 'handoff';
}

function computeStepState(stepKey, job) {
  if (!job) return 'upcoming';
  const s = job.status;
  const hasPauseHistory = (job.downtimes || []).length > 0;
  if (stepKey === 'dispatch') {
    return job.dispatchedAt || s !== 'ASSIGNED' ? 'done' : 'current';
  }
  if (stepKey === 'arrived') {
    if (job.arrivedAt || ['ARRIVED', 'IN_PROGRESS', 'PAUSED', 'INTERRUPTED', 'PENDING_VERIFICATION', 'COMPLETED'].includes(s)) {
      return 'done';
    }
    return s === 'DISPATCHED' ? 'current' : 'upcoming';
  }
  if (stepKey === 'start') {
    if (job.startedAt || ['IN_PROGRESS', 'PAUSED', 'INTERRUPTED', 'PENDING_VERIFICATION', 'COMPLETED'].includes(s)) {
      return 'done';
    }
    return s === 'ARRIVED' ? 'current' : 'upcoming';
  }
  if (stepKey === 'pause') {
    if (s === 'PAUSED' || s === 'INTERRUPTED') return 'done';
    if (s === 'IN_PROGRESS') return 'optional';
    return hasPauseHistory ? 'done' : 'upcoming';
  }
  if (stepKey === 'resume') {
    if (s === 'PAUSED' || s === 'INTERRUPTED') return 'current';
    if (hasPauseHistory && ['IN_PROGRESS', 'PENDING_VERIFICATION', 'COMPLETED'].includes(s)) {
      return 'done';
    }
    return 'upcoming';
  }
  if (stepKey === 'finish') {
    if (['PENDING_VERIFICATION', 'COMPLETED'].includes(s)) return 'done';
    if (s === 'IN_PROGRESS') return 'current';
    return 'upcoming';
  }
  return 'upcoming';
}

export default function OperatorJobExecutePage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const toast = useToast();

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const { data: mediaStatus } = useQuery({
    queryKey: ['operator', 'media-status'],
    queryFn: operatorApi.getMediaStatus,
  });

  // View step selection (automatically synced when job status changes)
  const [viewStep, setViewStep] = useState(null);
  const [lastJobStatus, setLastJobStatus] = useState(null);
  const [uploadingCount, setUploadingCount] = useState(0);

  // Step 1: Dispatch state
  const [dispatchLocation, setDispatchLocation] = useState('');
  const [dispatchNotes, setDispatchNotes] = useState('');

  // Step 2: Arrived state
  const [arrivalPhotoUrl, setArrivalPhotoUrl] = useState('');
  const [arrivalPhotoName, setArrivalPhotoName] = useState('');
  const [fieldAccessCondition, setFieldAccessCondition] = useState('');
  const [arrivalNotes, setArrivalNotes] = useState('');
  const [coords, setCoords] = useState(null);
  const [locationConsent, setLocationConsent] = useState(false);

  // Step 3: Start Work state (Meter Start + Field Area Verification)
  const [selectedEqId, setSelectedEqId] = useState('');
  const [startReading, setStartReading] = useState('');
  const [startMeterPhotoUrl, setStartMeterPhotoUrl] = useState('');
  const [startMeterPhotoName, setStartMeterPhotoName] = useState('');
  const [startAreaAcres, setStartAreaAcres] = useState('');
  const [startAreaDiscrepancyReason, setStartAreaDiscrepancyReason] = useState('');
  const [boundaryVerified, setBoundaryVerified] = useState(false);
  const [startNotes, setStartNotes] = useState('');

  // Step 4: Pause Work / Breakdown / Fuel / Backfill state
  const [pauseReason, setPauseReason] = useState(
    () => searchParams.get('reason') || 'STUCK_IN_SOIL'
  );
  const [pauseTreatment, setPauseTreatment] = useState('NON_BILLABLE');
  const [pauseEngineRunning, setPauseEngineRunning] = useState(true);
  const [pauseNotes, setPauseNotes] = useState('');
  const [pausePhotoUrl, setPausePhotoUrl] = useState('');
  const [pausePhotoName, setPausePhotoName] = useState('');

  // Step 4 — Breakdown fields (when pauseReason === 'EQUIPMENT_BREAKDOWN')
  const [brkCategory, setBrkCategory] = useState('BELT_OR_DRIVE');
  const [brkSeverity, setBrkSeverity] = useState('CRITICAL');
  const [brkMeterReading, setBrkMeterReading] = useState('');
  const [brkCompletedAcres, setBrkCompletedAcres] = useState('');
  const [brkLocationText, setBrkLocationText] = useState('');
  const [brkDescription, setBrkDescription] = useState('');
  const [brkRemainingNotes, setBrkRemainingNotes] = useState('');
  const [brkPhotoUrl, setBrkPhotoUrl] = useState('');
  const [brkPhotoName, setBrkPhotoName] = useState('');

  // Step 4 — Fuel fields (when pauseReason === 'FUEL_REFILL')
  const [fuelLiters, setFuelLiters] = useState('');
  const [fuelPricePerLiter, setFuelPricePerLiter] = useState('95');
  const [fuelEngineReading, setFuelEngineReading] = useState('');
  const [fuelStation, setFuelStation] = useState('');
  const [fuelReceiptRef, setFuelReceiptRef] = useState('');
  const [fuelReceiptUrl, setFuelReceiptUrl] = useState('');
  const [fuelReceiptName, setFuelReceiptName] = useState('');
  const [fuelSubmitKey, setFuelSubmitKey] = useState(
    () => `fuel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );

  // Step 4 — Optional manual/past downtime backfill
  const [showBackfill, setShowBackfill] = useState(false);
  const [bfStartTime, setBfStartTime] = useState(nowLocalInputValue);
  const [bfEndTime, setBfEndTime] = useState(nowLocalInputValue);
  const [bfReason, setBfReason] = useState('STUCK_IN_SOIL');
  const [bfTreatment, setBfTreatment] = useState('NON_BILLABLE');
  const [bfEngineRunning, setBfEngineRunning] = useState(true);
  const [bfNotes, setBfNotes] = useState('');

  // Step 5: Resume Work state
  const [resumePhotoUrl, setResumePhotoUrl] = useState('');
  const [resumePhotoName, setResumePhotoName] = useState('');
  const [resumeNotes, setResumeNotes] = useState('');
  const [equipSafeConfirmed, setEquipSafeConfirmed] = useState(false);
  const [segAuthRef, setSegAuthRef] = useState('');
  const [segStartMeter, setSegStartMeter] = useState('');

  // Step 6: Finish Work state (Work Completed Photo + End Meter + Final Area)
  const [completionPhotoUrl, setCompletionPhotoUrl] = useState('');
  const [completionPhotoName, setCompletionPhotoName] = useState('');
  const [endReading, setEndReading] = useState('');
  const [endMeterPhotoUrl, setEndMeterPhotoUrl] = useState('');
  const [endMeterPhotoName, setEndMeterPhotoName] = useState('');
  const [finalAcres, setFinalAcres] = useState('');
  const [finalDiscrepancyReason, setFinalDiscrepancyReason] = useState('');
  const [finishNotes, setFinishNotes] = useState('');

  const [pendingConfirm, setPendingConfirm] = useState(null);

  const trackUpload = (isBusy) => {
    setUploadingCount((c) => Math.max(0, c + (isBusy ? 1 : -1)));
  };

  // Sync URL query params (`?step=pause&reason=EQUIPMENT_BREAKDOWN`)
  useEffect(() => {
    const qStep = searchParams.get('step');
    const qReason = searchParams.get('reason');
    if (qReason && PAUSE_REASONS.some((r) => r.value === qReason)) {
      setPauseReason(qReason);
    }
    if (qStep && STEPS.some((s) => s.key === qStep)) {
      setViewStep(qStep);
    }
  }, [searchParams]);

  // Sync active step whenever backend job status transitions
  useEffect(() => {
    if (!job) return;
    if (lastJobStatus !== job.status) {
      const qStep = lastJobStatus === null ? searchParams.get('step') : null;
      setViewStep(getDefaultStep(job.status, qStep));
      setLastJobStatus(job.status);
    }
  }, [job, lastJobStatus, searchParams]);

  const eqOptions = useMemo(
    () =>
      (job?.resources || [])
        .filter((r) => r.equipmentId)
        .map((r) => ({
          value: r.equipmentId,
          label: `${r.equipmentCodeSnapshot || r.equipmentId} — ${
            r.equipmentNameSnapshot || r.resourceRole
          }`,
        })),
    [job?.resources]
  );

  const activeEqId = selectedEqId || eqOptions[0]?.value || '';
  const activeEq = (job?.resources || []).find((r) => r.equipmentId === activeEqId);
  const existingMeterForEq = (job?.meterReadings || []).find(
    (m) => m.equipmentId === activeEqId
  );
  const latestArea = job?.areaMeasurements?.[0] || null;
  const activePause = (job?.downtimes || []).find((d) => d.endTime === null) || null;
  const latestInspection = job?.inspections?.[0] || null;
  const hasCriticalInspection = (job?.inspections || []).some((i) => i.hasCriticalIssue);

  // Pre-fill persisted records once loaded so refresh never loses saved progress
  useEffect(() => {
    if (!job) return;
    const photos = job.photos || [];
    if (!arrivalPhotoUrl) {
      const p = photos.find((x) => x.category === 'ARRIVAL_SITE');
      if (p) {
        setArrivalPhotoUrl(p.fileUrl);
        setArrivalPhotoName(p.fileName);
      }
    }
    if (!startMeterPhotoUrl) {
      const p = photos.find((x) => x.category === 'METER_START');
      if (p) {
        setStartMeterPhotoUrl(p.fileUrl);
        setStartMeterPhotoName(p.fileName);
      }
    }
    if (!endMeterPhotoUrl) {
      const p = photos.find((x) => x.category === 'METER_END');
      if (p) {
        setEndMeterPhotoUrl(p.fileUrl);
        setEndMeterPhotoName(p.fileName);
      }
    }
    if (!completionPhotoUrl) {
      const p = photos.find((x) => x.category === 'FIELD_COMPLETION');
      if (p) {
        setCompletionPhotoUrl(p.fileUrl);
        setCompletionPhotoName(p.fileName);
      }
    }
    if (latestArea && !startAreaAcres) {
      setStartAreaAcres(String(latestArea.actualAreaAcres));
    }
    if (latestArea && !finalAcres) {
      setFinalAcres(String(latestArea.actualAreaAcres));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id]);

  // Pre-fill start/end readings when equipment changes or meter reading refreshes
  useEffect(() => {
    if (!existingMeterForEq) return;
    if (startReading === '' && existingMeterForEq.startReading != null) {
      setStartReading(String(existingMeterForEq.startReading));
    }
    if (endReading === '' && existingMeterForEq.endReading != null) {
      setEndReading(String(existingMeterForEq.endReading));
    }
    if (!startMeterPhotoUrl && existingMeterForEq.startPhotoUrl) {
      setStartMeterPhotoUrl(existingMeterForEq.startPhotoUrl);
    }
    if (!endMeterPhotoUrl && existingMeterForEq.endPhotoUrl) {
      setEndMeterPhotoUrl(existingMeterForEq.endPhotoUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEqId, existingMeterForEq?.id]);

  // Discrepancy helpers matching backend >= 15% rule
  const estimatedAcres = Number(job?.estimatedAcres || 0);
  const startDiscPct =
    estimatedAcres > 0 && Number(startAreaAcres) > 0
      ? (Math.abs(Number(startAreaAcres) - estimatedAcres) / estimatedAcres) * 100
      : 0;
  const startNeedsReason = startDiscPct >= 15;

  const finalDiscPct =
    estimatedAcres > 0 && Number(finalAcres) > 0
      ? (Math.abs(Number(finalAcres) - estimatedAcres) / estimatedAcres) * 100
      : 0;
  const finalNeedsReason = finalDiscPct >= 15;

  const effectiveStartMeter =
    startReading !== ''
      ? Number(startReading)
      : existingMeterForEq?.startReading != null
      ? Number(existingMeterForEq.startReading)
      : null;
  const liveEngineUsage =
    effectiveStartMeter != null && endReading !== '' && !Number.isNaN(Number(endReading))
      ? Number(endReading) - effectiveStartMeter
      : null;
  const computedFuelTotal = Number(fuelLiters || 0) * Number(fuelPricePerLiter || 0);

  // Mutations
  const dispatchMut = useMutation({
    mutationFn: () =>
      operatorApi.transitionJob(
        id,
        {
          toStatus: 'DISPATCHED',
          dispatchLocation: dispatchLocation || undefined,
          notes: dispatchNotes || undefined,
        },
        `dispatch-${id}-${Date.now()}`
      ),
    onSuccess: () => {
      toast.success('Step 1 complete: Job dispatched');
      setDispatchNotes('');
      setPendingConfirm(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
    },
  });

  const arrivedMut = useMutation({
    mutationFn: () =>
      operatorApi.transitionJob(
        id,
        {
          toStatus: 'ARRIVED',
          fieldAccessCondition: fieldAccessCondition || undefined,
          arrivalNotes: arrivalNotes || undefined,
          notes: arrivalNotes || 'Field arrival confirmed with photo proof',
          arrivalLatitude: coords ? coords.lat : undefined,
          arrivalLongitude: coords ? coords.lng : undefined,
          locationConsentGiven: Boolean(coords && locationConsent),
        },
        `arrived-${id}-${Date.now()}`
      ),
    onSuccess: () => {
      toast.success('Step 2 complete: Arrival confirmed with photo proof');
      setPendingConfirm(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
    },
  });

  const startWorkMut = useMutation({
    mutationFn: async () => {
      // 1. Save start meter reading + start meter photo
      if (activeEqId) {
        await operatorApi.recordMeter(id, {
          equipmentId: activeEqId,
          equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
          equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
          startReading: Number(startReading),
          endReading:
            existingMeterForEq?.endReading != null ? existingMeterForEq.endReading : null,
          startPhotoUrl: startMeterPhotoUrl || null,
        });
      }

      // 2. Save field area verification measurement (skip duplicate if unchanged)
      const enteredArea = Number(startAreaAcres);
      const areaChanged =
        !latestArea || Number(latestArea.actualAreaAcres) !== enteredArea;
      if (enteredArea > 0 && areaChanged) {
        await operatorApi.recordArea(id, {
          actualAreaAcres: enteredArea,
          discrepancyReason: startAreaDiscrepancyReason || undefined,
        });
      }

      // 3. Transition job ARRIVED -> IN_PROGRESS
      return operatorApi.transitionJob(
        id,
        {
          toStatus: 'IN_PROGRESS',
          notes:
            startNotes ||
            `Started work (meter: ${startReading} hrs, verified area: ${startAreaAcres} ac)`,
        },
        `start-${id}-${Date.now()}`
      );
    },
    onSuccess: () => {
      toast.success('Step 3 complete: Start meter, area & job started');
      setStartNotes('');
      setPendingConfirm(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
  });

  const pauseSimpleMut = useMutation({
    mutationFn: () =>
      operatorApi.pauseJob(
        id,
        {
          equipmentId: activeEqId || null,
          equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
          reason: pauseReason,
          proposedTreatment: pauseTreatment,
          engineRunning: pauseEngineRunning,
          photoUrl: pausePhotoUrl || null,
          notes: pauseNotes || undefined,
        },
        `pause-${id}-${Date.now()}`
      ),
    onSuccess: () => {
      toast.success('Step 4 complete: Job paused & downtime started');
      setPauseNotes('');
      setPausePhotoUrl('');
      setPausePhotoName('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const pauseBreakdownMut = useMutation({
    mutationFn: async () => {
      const dtNotes =
        pauseNotes || `Breakdown (${brkCategory}, ${brkSeverity}): ${brkDescription}`;
      // 1. Open downtime record (auto-closed cleanly when interrupted job resumes)
      await operatorApi.recordDowntime(id, {
        equipmentId: activeEqId || null,
        equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
        startTime: new Date().toISOString(),
        endTime: null,
        reason: 'EQUIPMENT_BREAKDOWN',
        proposedTreatment: pauseTreatment,
        engineRunning: pauseEngineRunning,
        notes: dtNotes,
        photoUrl: brkPhotoUrl || null,
      });

      // 2. Submit breakdown to Rohit & interrupt job safely
      return operatorApi.reportBreakdown(id, {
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
    },
    onSuccess: (res) => {
      toast.success(
        `Breakdown reported (${
          res?.adapterRes?.breakdownCode || 'SAVED'
        }). Mechanic notified & job interrupted.`
      );
      setPendingConfirm(null);
      setPauseNotes('');
      setBrkDescription('');
      setBrkMeterReading('');
      setBrkCompletedAcres('');
      setBrkLocationText('');
      setBrkRemainingNotes('');
      setBrkPhotoUrl('');
      setBrkPhotoName('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
  });

  const fuelMut = useMutation({
    mutationFn: async ({ alsoPause }) => {
      if (alsoPause) {
        await operatorApi.pauseJob(
          id,
          {
            equipmentId: activeEqId || null,
            equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
            reason: 'FUEL_REFILL',
            proposedTreatment: pauseTreatment,
            engineRunning: pauseEngineRunning,
            photoUrl: fuelReceiptUrl || null,
            notes:
              pauseNotes ||
              `Fuel refill: ${fuelLiters} L @ ₹${fuelPricePerLiter}/L${
                fuelStation ? ` (${fuelStation})` : ''
              }`,
          },
          `pause-fuel-${id}-${Date.now()}`
        );
      }

      return operatorApi.submitFuel(
        id,
        {
          equipmentId: activeEqId,
          equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
          equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
          liters: fuelLiters,
          pricePerLiter: fuelPricePerLiter,
          totalCost: computedFuelTotal,
          engineReading: fuelEngineReading === '' ? null : fuelEngineReading,
          fuelStation: fuelStation || null,
          receiptReference: fuelReceiptRef || null,
          receiptUrl: fuelReceiptUrl || null,
          notes: pauseNotes || null,
          idempotencyKey: fuelSubmitKey,
        },
        fuelSubmitKey
      );
    },
    onSuccess: (res, vars) => {
      toast.success(
        vars.alsoPause
          ? `Job paused & fuel logged (${res.fuelLogCode || 'SAVED'})`
          : `Fuel entry saved (${res.fuelLogCode || 'SAVED'})`
      );
      setPauseNotes('');
      setFuelLiters('');
      setFuelEngineReading('');
      setFuelStation('');
      setFuelReceiptRef('');
      setFuelReceiptUrl('');
      setFuelReceiptName('');
      setFuelSubmitKey(`fuel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
  });

  const backfillMut = useMutation({
    mutationFn: () =>
      operatorApi.recordDowntime(id, {
        equipmentId: activeEqId || null,
        equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot || null,
        startTime: new Date(bfStartTime).toISOString(),
        endTime: bfEndTime ? new Date(bfEndTime).toISOString() : null,
        reason: bfReason,
        proposedTreatment: bfTreatment,
        engineRunning: bfEngineRunning,
        notes: bfNotes || undefined,
      }),
    onSuccess: () => {
      toast.success('Past downtime window logged');
      setBfNotes('');
      setShowBackfill(false);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const resumePauseMut = useMutation({
    mutationFn: () =>
      operatorApi.resumeFromPause(id, {
        notes:
          resumeNotes ||
          `Resumed work with photo proof${resumePhotoName ? ` (${resumePhotoName})` : ''}`,
        equipmentConditionConfirmed: equipSafeConfirmed,
      }),
    onSuccess: () => {
      toast.success('Step 5 complete: Work resumed & downtime closed');
      setResumeNotes('');
      setResumePhotoUrl('');
      setResumePhotoName('');
      setEquipSafeConfirmed(false);
      setPendingConfirm(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
    },
  });

  const resumeSegMut = useMutation({
    mutationFn: () =>
      operatorApi.resumeSegment(id, {
        authorizationRef: segAuthRef || undefined,
        startMeterReading: segStartMeter === '' ? null : segStartMeter,
        notes: resumeNotes || 'Resuming interrupted field job after safety clearance',
      }),
    onSuccess: () => {
      toast.success('Replacement / resumed execution segment started');
      setResumeNotes('');
      setSegAuthRef('');
      setSegStartMeter('');
      setEquipSafeConfirmed(false);
      setPendingConfirm(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
    },
  });

  const finishWorkMut = useMutation({
    mutationFn: async () => {
      // 1. Save end meter reading + end meter photo
      if (activeEqId) {
        await operatorApi.recordMeter(id, {
          equipmentId: activeEqId,
          equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
          equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
          startReading: effectiveStartMeter ?? 0,
          endReading: Number(endReading),
          startPhotoUrl: startMeterPhotoUrl || existingMeterForEq?.startPhotoUrl || null,
          endPhotoUrl: endMeterPhotoUrl || null,
        });
      }

      // 2. Update final completed area if provided & changed
      const enteredFinal = Number(finalAcres);
      const areaChanged =
        !latestArea || Number(latestArea.actualAreaAcres) !== enteredFinal;
      if (enteredFinal > 0 && areaChanged) {
        await operatorApi.recordArea(id, {
          actualAreaAcres: enteredFinal,
          discrepancyReason: finalDiscrepancyReason || undefined,
        });
      }

      // 3. Submit job for farmer verification
      return operatorApi.transitionJob(
        id,
        {
          toStatus: 'PENDING_VERIFICATION',
          notes:
            finishNotes ||
            `Finished work (end meter: ${endReading} hrs, final area: ${finalAcres} ac)`,
        },
        `finish-${id}-${Date.now()}`
      );
    },
    onSuccess: () => {
      toast.success('Step 6 complete: Submitted for Farmer Verification!');
      setFinishNotes('');
      setPendingConfirm(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
  });

  const captureOptionalLocation = () => {
    if (!locationConsent) {
      toast.error('Please tick the location consent checkbox first.');
      return;
    }
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        toast.success('One-time field arrival coordinates captured.');
      },
      () => toast.error('Location permission was denied or unavailable.')
    );
  };

  if (isLoading) return <LoadingSkeleton rows={5} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const activeStep = viewStep || getDefaultStep(job.status, searchParams.get('step'));
  const isUploading = uploadingCount > 0;
  const anyMutPending =
    dispatchMut.isPending ||
    arrivedMut.isPending ||
    startWorkMut.isPending ||
    pauseSimpleMut.isPending ||
    pauseBreakdownMut.isPending ||
    fuelMut.isPending ||
    backfillMut.isPending ||
    resumePauseMut.isPending ||
    resumeSegMut.isPending ||
    finishWorkMut.isPending;
  const isBusy = isUploading || anyMutPending;

  const isBreakdown = pauseReason === 'EQUIPMENT_BREAKDOWN';
  const isFuel = pauseReason === 'FUEL_REFILL';
  const hours = job.approvedWorkHours?.[0];
  const primaryMachine = (job.resources || []).find((r) => r.resourceRole === 'PRIMARY_MACHINE');

  const handleEquipmentChange = (newEqId) => {
    setSelectedEqId(newEqId);
    const m = (job?.meterReadings || []).find((x) => x.equipmentId === newEqId);
    const eqPhotos = (job?.photos || []).filter((p) => !p.equipmentId || p.equipmentId === newEqId);
    setStartReading(m?.startReading != null ? String(m.startReading) : '');
    setEndReading(m?.endReading != null ? String(m.endReading) : '');
    const smPhoto = m?.startPhotoUrl || eqPhotos.find((p) => p.category === 'METER_START')?.fileUrl || '';
    const emPhoto = m?.endPhotoUrl || eqPhotos.find((p) => p.category === 'METER_END')?.fileUrl || '';
    setStartMeterPhotoUrl(smPhoto);
    setStartMeterPhotoName(eqPhotos.find((p) => p.fileUrl === smPhoto)?.fileName || '');
    setEndMeterPhotoUrl(emPhoto);
    setEndMeterPhotoName(eqPhotos.find((p) => p.fileUrl === emPhoto)?.fileName || '');
  };

  const handleSelectStep = (stepKey) => {
    setViewStep(stepKey);
    if (stepKey === 'pause') {
      setSearchParams({ step: 'pause', reason: pauseReason }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const handlePauseReasonChange = (val) => {
    setPauseReason(val);
    setSearchParams({ step: 'pause', reason: val }, { replace: true });
  };

  // Step action validators
  const handleArrivedSubmit = () => {
    if (!arrivalPhotoUrl) {
      toast.error('Please upload an arrival photo proof before confirming arrival.');
      return;
    }
    setPendingConfirm({
      type: 'ARRIVED',
      title: 'Confirm Field Arrival?',
      message: 'Saves arrival timestamp, computes non-billable travel time, and records your arrival photo proof.',
      confirmLabel: 'Confirm Arrival',
      variant: 'primary',
    });
  };

  const handleStartWorkSubmit = () => {
    if (hasCriticalInspection) {
      toast.error('Blocked: Critical pre-job inspection issue must be resolved or reported as a breakdown.');
      return;
    }
    if (activeEqId) {
      if (startReading === '' || Number(startReading) < 0) {
        toast.error('Enter a valid starting engine meter reading (>= 0).');
        return;
      }
      if (!startMeterPhotoUrl) {
        toast.error('Please upload a photo of the starting meter reading.');
        return;
      }
    }
    if (!startAreaAcres || Number(startAreaAcres) <= 0) {
      toast.error('Enter the verified field area in acres.');
      return;
    }
    if (startNeedsReason && startAreaDiscrepancyReason.trim().length < 3) {
      toast.error(
        `Area differs by ${startDiscPct.toFixed(1)}% from booking estimate — please explain the discrepancy.`
      );
      return;
    }
    if (!boundaryVerified) {
      toast.error('Confirm that the field boundary and crop match the assignment.');
      return;
    }
    setPendingConfirm({
      type: 'START_WORK',
      title: 'Save Start Readings & Begin Work?',
      message: 'Saves starting meter reading, verified field area, and starts the live IN_PROGRESS job timer.',
      confirmLabel: 'Start Work Now',
      variant: 'primary',
    });
  };

  const handlePauseSubmit = (e) => {
    e.preventDefault();
    if (isBreakdown) {
      if (['COMPLETED', 'CANCELLED'].includes(job.status)) {
        toast.error('Cannot report breakdown on a closed job.');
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
      setPendingConfirm({
        type: 'BREAKDOWN',
        title: 'Confirm Pause & Machine Breakdown?',
        message:
          'Opens a breakdown downtime log, interrupts this job safely, blocks the machine in Rohit’s fleet, and alerts the Mechanic team.',
        confirmLabel: 'Submit Breakdown',
        variant: 'danger',
      });
      return;
    }
    if (isFuel) {
      if (!activeEqId) {
        toast.error('Select equipment for fuel refill.');
        return;
      }
      if (!fuelLiters || Number(fuelLiters) <= 0) {
        toast.error('Enter valid diesel quantity in litres.');
        return;
      }
      if (!fuelPricePerLiter || Number(fuelPricePerLiter) <= 0) {
        toast.error('Enter valid price per litre.');
        return;
      }
      fuelMut.mutate({ alsoPause: job.status === 'IN_PROGRESS' });
      return;
    }
    if (job.status !== 'IN_PROGRESS') {
      toast.error(`Job must be IN_PROGRESS to pause (currently ${job.status}).`);
      return;
    }
    pauseSimpleMut.mutate();
  };

  const handleBackfillSubmit = (e) => {
    e.preventDefault();
    if (!bfStartTime || !bfEndTime) {
      toast.error('Start and end timestamps are required.');
      return;
    }
    if (new Date(bfEndTime) <= new Date(bfStartTime)) {
      toast.error('End time must be after start time.');
      return;
    }
    backfillMut.mutate();
  };

  const handleResumeSubmit = () => {
    if (!resumePhotoUrl) {
      toast.error('Please upload a photo showing resumed work before continuing.');
      return;
    }
    if (!equipSafeConfirmed) {
      toast.error('Please confirm equipment and field safety before resuming work.');
      return;
    }
    if (job.status === 'INTERRUPTED') {
      setPendingConfirm({
        type: 'RESUME_SEGMENT',
        title: 'Start Resumed / Replacement Segment?',
        message:
          'Backend verifies equipment safety clearance with Rohit, closes open breakdown downtime, and starts a new execution segment.',
        confirmLabel: 'Confirm & Resume Segment',
        variant: 'primary',
      });
      return;
    }
    setPendingConfirm({
      type: 'RESUME_PAUSE',
      title: 'Confirm Resume Work?',
      message: 'Closes the active downtime interval and resumes IN_PROGRESS with your photo proof.',
      confirmLabel: 'Confirm & Resume',
      variant: 'primary',
    });
  };

  const handleFinishSubmit = () => {
    if (activePause) {
      toast.error('Close the active pause in Step 5 (Resume Work) before finishing the job.');
      return;
    }
    if (!completionPhotoUrl) {
      toast.error('Please upload a photo of the completed field work.');
      return;
    }
    if (activeEqId) {
      if (endReading === '' || Number(endReading) < 0) {
        toast.error('Enter the ending engine meter reading.');
        return;
      }
      if (effectiveStartMeter != null && Number(endReading) < effectiveStartMeter) {
        toast.error(
          `Ending meter (${endReading}) cannot be less than starting meter (${effectiveStartMeter}).`
        );
        return;
      }
      if (!endMeterPhotoUrl) {
        toast.error('Please upload a photo of the ending meter reading.');
        return;
      }
    }
    if (!finalAcres || Number(finalAcres) <= 0) {
      toast.error('Enter the final actual completed area in acres.');
      return;
    }
    if (finalNeedsReason && finalDiscrepancyReason.trim().length < 3) {
      toast.error(
        `Final area differs by ${finalDiscPct.toFixed(1)}% from booking estimate — please explain why.`
      );
      return;
    }
    setPendingConfirm({
      type: 'FINISH_WORK',
      title: 'Finish Work & Submit for Verification?',
      message:
        'Saves end meter reading, final acreage, and completion photos, then opens Farmer Verification.',
      confirmLabel: 'Submit for Verification',
      variant: 'primary',
    });
  };

  const runPendingConfirm = () => {
    if (!pendingConfirm) return;
    if (pendingConfirm.type === 'DISPATCH') dispatchMut.mutate();
    else if (pendingConfirm.type === 'ARRIVED') arrivedMut.mutate();
    else if (pendingConfirm.type === 'START_WORK') startWorkMut.mutate();
    else if (pendingConfirm.type === 'BREAKDOWN') pauseBreakdownMut.mutate();
    else if (pendingConfirm.type === 'RESUME_PAUSE') resumePauseMut.mutate();
    else if (pendingConfirm.type === 'RESUME_SEGMENT') resumeSegMut.mutate();
    else if (pendingConfirm.type === 'FINISH_WORK') finishWorkMut.mutate();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Execute: ${job.jobNumber}`}
        subtitle={`${job.rentalServiceName} · ${job.farmerNameSnapshot} · ${job.villageNameSnapshot}`}
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      {/* Cloudinary status notice when not configured */}
      {mediaStatus && !mediaStatus.cloudinaryConfigured && (
        <div className="flex items-center gap-2 rounded-btn border border-warning/40 bg-[#fffbeb] px-3.5 py-2.5 text-[12px] text-[#92400e]">
          <HardDrive className="h-4 w-4 shrink-0" />
          <span>
            <strong>Cloudinary not configured:</strong> Set <code>CLOUDINARY_URL</code> in{' '}
            <code>backend/.env</code> and restart the backend to enable photo uploads.
          </span>
        </div>
      )}

      {/* 6-Step Visual Progress Stepper */}
      <div className="rounded-card border border-border bg-card p-3 sm:p-4">
        <div className="-mx-1 overflow-x-auto pb-1">
          <div className="grid min-w-[600px] grid-cols-6 gap-2 px-1">
            {STEPS.map((st) => {
              const stState = computeStepState(st.key, job);
              const isSelected = activeStep === st.key;
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => handleSelectStep(st.key)}
                  className={`flex min-h-[58px] flex-col items-center justify-center rounded-btn border px-2 py-2 text-center transition-colors ${
                    isSelected
                      ? 'border-primary bg-primary text-white shadow-sm'
                      : stState === 'done'
                      ? 'border-success/40 bg-[#f0fdf4] text-[#166534] hover:bg-[#dcfce7]'
                      : stState === 'current'
                      ? 'border-primary/50 bg-secondary/40 text-ink hover:bg-secondary/60'
                      : 'border-border bg-app-bg/60 text-muted hover:bg-app-bg'
                  }`}
                >
                  <span
                    className={`mb-0.5 flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                      isSelected
                        ? 'bg-white text-primary'
                        : stState === 'done'
                        ? 'bg-success text-white'
                        : 'bg-border/80 text-ink'
                    }`}
                  >
                    {stState === 'done' && !isSelected ? '✓' : st.num}
                  </span>
                  <span className="text-[11px] font-semibold leading-tight">{st.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Helpful quick toggle when IN_PROGRESS */}
        {job.status === 'IN_PROGRESS' && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
            <Button
              size="sm"
              variant={activeStep === 'finish' ? 'primary' : 'outline'}
              icon={CheckCircle2}
              className="flex-1 min-h-[40px]"
              onClick={() => handleSelectStep('finish')}
            >
              Finish Work (Step 6)
            </Button>
            <Button
              size="sm"
              variant={activeStep === 'pause' ? 'danger' : 'secondary'}
              icon={Pause}
              className="flex-1 min-h-[40px]"
              onClick={() => handleSelectStep('pause')}
            >
              Pause / Breakdown / Fuel (Step 4)
            </Button>
          </div>
        )}
      </div>

      {/* Step 1: Dispatch */}
      {activeStep === 'dispatch' && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Navigation className="h-5 w-5 text-primary" />
              <h3 className="text-[16px] font-semibold text-ink">Step 1: Dispatch to Field</h3>
            </div>
            {job.dispatchedAt && (
              <StatusBadge status="COMPLETED" label={`Dispatched ${formatDateTimeIST(job.dispatchedAt)}`} />
            )}
          </div>

          {/* Pre-departure summary check */}
          <div className="rounded-btn border border-border bg-app-bg p-3.5 text-[13px] space-y-2">
            <p className="font-semibold text-ink">Pre-Departure Checklist</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <Tractor className="h-4 w-4 text-primary shrink-0" />
                <span>
                  Machine:{' '}
                  <strong>
                    {primaryMachine?.equipmentCodeSnapshot || 'Assigned'}{' '}
                    {primaryMachine?.equipmentNameSnapshot
                      ? `— ${primaryMachine.equipmentNameSnapshot}`
                      : ''}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-primary shrink-0" />
                {job.farmerPhoneSnapshot ? (
                  <a
                    href={`tel:${job.farmerPhoneSnapshot}`}
                    className="font-medium text-primary hover:underline"
                  >
                    Call {job.farmerNameSnapshot}: {job.farmerPhoneSnapshot}
                  </a>
                ) : (
                  <span>Farmer: {job.farmerNameSnapshot}</span>
                )}
              </div>
            </div>
            <p className="text-[12px] text-muted">
              Destination: <strong>{job.villageNameSnapshot}</strong> · {job.fieldNameSnapshot} (
              {job.cropType})
              {job.fieldAccessNotes ? ` — ${job.fieldAccessNotes}` : ''}
            </p>
          </div>

          {/* Optional pre-job inspection status prompt */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-border bg-secondary/25 px-3.5 py-2.5 text-[12px]">
            <div className="flex items-center gap-2">
              {hasCriticalInspection ? (
                <ShieldAlert className="h-4 w-4 text-danger shrink-0" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
              )}
              <span>
                {latestInspection
                  ? `Pre-Job Safety Inspection: ${latestInspection.overallResult}`
                  : 'Recommended: Run quick Pre-Job Safety Inspection before leaving the yard.'}
              </span>
            </div>
            <Link to={`/operator/jobs/${job.id}/inspection`}>
              <Button size="sm" variant="outline" className="min-h-[36px]">
                {latestInspection ? 'View Inspection' : 'Open Inspection'}
              </Button>
            </Link>
          </div>

          {job.status === 'ASSIGNED' ? (
            <>
              <Input
                id="dispatch-location"
                name="dispatchLocation"
                label="Starting Location (Optional)"
                value={dispatchLocation}
                onChange={(e) => setDispatchLocation(e.target.value)}
                placeholder="e.g., Dharti Main Yard, Indore"
                className="min-h-[44px]"
              />
              <Textarea
                id="dispatch-notes"
                name="dispatchNotes"
                label="Dispatch Notes (Optional)"
                value={dispatchNotes}
                onChange={(e) => setDispatchNotes(e.target.value)}
                placeholder="e.g., Fuel checked, rotavator attached, departing yard..."
              />
              <Button
                variant="primary"
                className="w-full min-h-[48px]"
                icon={Navigation}
                loading={dispatchMut.isPending}
                onClick={() =>
                  setPendingConfirm({
                    type: 'DISPATCH',
                    title: 'Start Journey (Dispatch)?',
                    message: 'Records departure timestamp and moves this job to DISPATCHED.',
                    confirmLabel: 'Confirm Dispatch',
                    variant: 'primary',
                  })
                }
              >
                Confirm &amp; Start Journey (Dispatch)
              </Button>
            </>
          ) : (
            <div className="rounded-btn border border-success/30 bg-[#f0fdf4] p-3 text-[13px] text-[#166534]">
              Dispatched at <strong>{formatDateTimeIST(job.dispatchedAt)}</strong>
              {job.dispatchLocation ? ` from ${job.dispatchLocation}` : ''}.
            </div>
          )}
        </div>
      )}

      {/* Step 2: Arrived -> Photo Proof */}
      {activeStep === 'arrived' && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-primary" />
              <h3 className="text-[16px] font-semibold text-ink">
                Step 2: Arrived at Field (Photo Proof)
              </h3>
            </div>
            {job.travelDurationMins != null && (
              <span className="text-[12px] text-muted">
                Travel time (non-billable): <strong>{job.travelDurationMins} min</strong>
              </span>
            )}
          </div>

          {job.status === 'DISPATCHED' ? (
            <>
              <StepPhotoUploader
                jobId={job.id}
                label="Field Arrival Photo Proof"
                category="ARRIVAL_SITE"
                caption="Field arrival photo proof"
                equipmentId={activeEqId}
                required
                value={arrivalPhotoUrl}
                existingFileName={arrivalPhotoName}
                onUploadingChange={trackUpload}
                onUploaded={(photo) => {
                  setArrivalPhotoUrl(photo.fileUrl);
                  setArrivalPhotoName(photo.fileName);
                  queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                }}
              />

              <Input
                id="field-access"
                name="fieldAccessCondition"
                label="Field Access / Soil Condition"
                value={fieldAccessCondition}
                onChange={(e) => setFieldAccessCondition(e.target.value)}
                placeholder="e.g., Wet black soil near canal gate"
                className="min-h-[44px]"
              />

              <Textarea
                id="arrival-notes"
                name="arrivalNotes"
                label="Arrival Notes (Optional)"
                value={arrivalNotes}
                onChange={(e) => setArrivalNotes(e.target.value)}
                placeholder="e.g., Reached field gate, met farmer, checking boundaries..."
              />

              <div className="rounded-btn border border-border bg-app-bg p-3 space-y-2">
                <label className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={locationConsent}
                    onChange={(e) => setLocationConsent(e.target.checked)}
                    className="mt-0.5 h-5 w-5 accent-primary"
                  />
                  <span>
                    Optional: Capture one-time GPS coordinates strictly for field check-in (no
                    continuous tracking).
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    icon={MapPin}
                    className="min-h-[40px]"
                    onClick={captureOptionalLocation}
                  >
                    Capture Arrival Coordinates
                  </Button>
                  {coords && (
                    <span className="text-[12px] font-medium text-success">
                      {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                    </span>
                  )}
                </div>
              </div>

              <Button
                variant="primary"
                className="w-full min-h-[48px]"
                icon={MapPin}
                disabled={isBusy}
                loading={arrivedMut.isPending}
                onClick={handleArrivedSubmit}
              >
                Confirm Arrival with Photo Proof
              </Button>
            </>
          ) : job.arrivedAt ? (
            <div className="rounded-btn border border-success/30 bg-[#f0fdf4] p-3 text-[13px] space-y-2 text-[#166534]">
              <p>
                Arrived at <strong>{formatDateTimeIST(job.arrivedAt)}</strong>
                {job.fieldAccessCondition ? ` · Access: ${job.fieldAccessCondition}` : ''}
              </p>
              {arrivalPhotoUrl && (
                <div className="max-w-xs">
                  <MediaPreview
                    url={arrivalPhotoUrl}
                    fileName={arrivalPhotoName || 'arrival-proof'}
                    className="h-36 w-full object-cover"
                  />
                </div>
              )}
            </div>
          ) : (
            <p className="text-[13px] text-muted">Complete Step 1 (Dispatch) first.</p>
          )}
        </div>
      )}

      {/* Step 3: Start Work — Meter Start Reading + Photo + Field Area Verification */}
      {activeStep === 'start' && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <div className="flex items-center gap-2">
            <Play className="h-5 w-5 text-primary" />
            <h3 className="text-[16px] font-semibold text-ink">
              Step 3: Start Work (Start Meter &amp; Area Verification)
            </h3>
          </div>

          {/* Pre-job safety inspection gate */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-btn border p-3 text-[13px] ${
              hasCriticalInspection
                ? 'border-danger/40 bg-[#fef2f2] text-danger'
                : latestInspection
                ? 'border-success/30 bg-[#f0fdf4] text-[#166534]'
                : 'border-warning/40 bg-[#fffbeb] text-[#92400e]'
            }`}
          >
            <div className="flex items-start gap-2">
              {hasCriticalInspection ? (
                <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
              ) : (
                <ShieldCheck className="h-5 w-5 shrink-0 mt-0.5" />
              )}
              <div>
                {hasCriticalInspection ? (
                  <p>
                    <strong>Safety Block:</strong> A critical inspection issue is unresolved. Start
                    Work is blocked — report a breakdown instead.
                  </p>
                ) : latestInspection ? (
                  <p>
                    <strong>Safety Inspection Passed:</strong> {latestInspection.overallResult} (
                    {latestInspection.inspectionCode})
                  </p>
                ) : (
                  <p>
                    <strong>Pre-Job Inspection recommended:</strong> Inspect tractor, oil, tyres,
                    and attachments before starting.
                  </p>
                )}
              </div>
            </div>
            <Link to={`/operator/jobs/${job.id}/inspection`}>
              <Button size="sm" variant={hasCriticalInspection ? 'danger' : 'outline'}>
                {hasCriticalInspection ? 'View Issue' : 'Inspection'}
              </Button>
            </Link>
          </div>

          {job.status === 'ARRIVED' ? (
            <>
              {/* Equipment & Starting Meter Reading */}
              {activeEqId && (
                <div className="rounded-btn border border-border bg-app-bg/50 p-3.5 space-y-3">
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                    <Gauge className="h-4 w-4 text-primary" />
                    <span>Starting Engine-Hour Meter</span>
                  </div>

                  <Select
                    id="start-equipment"
                    name="startEquipmentId"
                    label="Assigned Equipment"
                    value={activeEqId}
                    onChange={(e) => handleEquipmentChange(e.target.value)}
                    options={eqOptions}
                    className="min-h-[44px]"
                  />

                  <Input
                    id="start-meter-input"
                    name="startReading"
                    label="Start Meter Reading (hrs)"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0"
                    required
                    value={startReading}
                    onChange={(e) => setStartReading(e.target.value)}
                    placeholder="e.g. 1250"
                    className="min-h-[44px]"
                  />

                  {existingMeterForEq?.rohitComparisonNote && (
                    <p className="text-[11px] text-muted">
                      {existingMeterForEq.rohitComparisonNote}
                    </p>
                  )}

                  <StepPhotoUploader
                    jobId={job.id}
                    label="Start Meter Reading Photo"
                    category="METER_START"
                    caption="Start engine meter reading photo"
                    equipmentId={activeEqId}
                    required
                    value={startMeterPhotoUrl}
                    existingFileName={startMeterPhotoName}
                    onUploadingChange={trackUpload}
                    onUploaded={(photo) => {
                      setStartMeterPhotoUrl(photo.fileUrl);
                      setStartMeterPhotoName(photo.fileName);
                      queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                    }}
                  />
                </div>
              )}

              {/* Field Area Verification Input */}
              <div className="rounded-btn border border-border bg-app-bg/50 p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <Ruler className="h-4 w-4 text-primary" />
                  <span>Field Area Verification</span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 rounded-btn border border-border bg-white p-3 text-[13px]">
                  <div>
                    <p className="text-[11px] text-muted">Registered Field (Read-Only)</p>
                    <p className="font-semibold text-ink">
                      {job.registeredAreaOriginal || '—'} ({job.registeredAreaAcres || '—'} ac)
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted">Booking Estimate (Read-Only)</p>
                    <p className="font-semibold text-ink">{job.estimatedAcres} acres</p>
                  </div>
                </div>

                <Input
                  id="start-area-input"
                  name="startAreaAcres"
                  label="Verified Working Field Area (Acres)"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  required
                  value={startAreaAcres}
                  onChange={(e) => setStartAreaAcres(e.target.value)}
                  placeholder={`e.g. ${job.estimatedAcres || '3.0'}`}
                  className="min-h-[44px]"
                />

                {startNeedsReason && (
                  <div className="rounded-btn border border-warning/40 bg-[#fffbeb] p-3 space-y-2">
                    <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[#92400e]">
                      <AlertTriangle className="h-4 w-4" />
                      {startDiscPct.toFixed(1)}% difference from booking estimate — explanation
                      required for manager review.
                    </p>
                    <Textarea
                      id="start-area-reason"
                      name="startAreaDiscrepancyReason"
                      label="Discrepancy Explanation"
                      required
                      value={startAreaDiscrepancyReason}
                      onChange={(e) => setStartAreaDiscrepancyReason(e.target.value)}
                      placeholder="e.g., Farmer stated 12 bigha; actual verified field is ~3.0 acres."
                    />
                  </div>
                )}

                <label className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={boundaryVerified}
                    onChange={(e) => setBoundaryVerified(e.target.checked)}
                    className="mt-0.5 h-5 w-5 accent-primary"
                  />
                  <span>
                    I verified the field boundaries and crop type (<strong>{job.cropType}</strong>)
                    with the farmer before starting work.
                  </span>
                </label>
              </div>

              <Textarea
                id="start-work-notes"
                name="startNotes"
                label="Initial Field Condition / Start Notes (Optional)"
                value={startNotes}
                onChange={(e) => setStartNotes(e.target.value)}
                placeholder="e.g., Black soil slightly damp on east corner..."
              />

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="primary"
                  className="flex-1 min-h-[48px]"
                  icon={Play}
                  disabled={isBusy || hasCriticalInspection}
                  loading={startWorkMut.isPending}
                  onClick={handleStartWorkSubmit}
                >
                  Save Meter &amp; Area and Start Work
                </Button>
                {hasCriticalInspection && (
                  <Button
                    variant="danger"
                    className="min-h-[48px]"
                    icon={Wrench}
                    onClick={() => {
                      setPauseReason('EQUIPMENT_BREAKDOWN');
                      handleSelectStep('pause');
                    }}
                  >
                    Report Breakdown
                  </Button>
                )}
              </div>
            </>
          ) : job.startedAt ? (
            <div className="rounded-btn border border-success/30 bg-[#f0fdf4] p-3 text-[13px] space-y-2 text-[#166534]">
              <p>
                Work started at <strong>{formatDateTimeIST(job.startedAt)}</strong>.
                {existingMeterForEq?.startReading != null &&
                  ` Start Meter: ${existingMeterForEq.startReading} hrs.`}
                {latestArea ? ` Verified Area: ${latestArea.actualAreaAcres} ac.` : ''}
              </p>
            </div>
          ) : (
            <p className="text-[13px] text-muted">Complete Steps 1 &amp; 2 (Dispatch &amp; Arrived) first.</p>
          )}
        </div>
      )}

      {/* Step 4: Pause Work / Breakdown / Fuel / Backfill */}
      {activeStep === 'pause' && (
        <div className="space-y-4">
          <form
            onSubmit={handlePauseSubmit}
            className="rounded-card border border-border bg-card p-card space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isBreakdown ? (
                  <Wrench className="h-5 w-5 text-danger" />
                ) : isFuel ? (
                  <Fuel className="h-5 w-5 text-primary" />
                ) : (
                  <Pause className="h-5 w-5 text-warning" />
                )}
                <h3 className="text-[16px] font-semibold text-ink">
                  Step 4: Pause Work &amp; Downtime / Breakdown / Fuel
                </h3>
              </div>
              {activePause && <StatusBadge status="PAUSED" label="Pause Active" />}
            </div>

            {mediaStatus?.cloudinaryConfigured && (
              <div className="flex items-center gap-2 rounded-btn border border-success/30 bg-[#f0fdf4] px-3 py-2 text-[12px] text-[#166534]">
                <Cloud className="h-4 w-4 shrink-0" />
                <span>
                  Evidence photos upload directly to Cloudinary folder{' '}
                  <code>{mediaStatus.folder}</code>.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                id="pause-reason"
                name="reason"
                label="Reason"
                value={pauseReason}
                onChange={(e) => handlePauseReasonChange(e.target.value)}
                options={PAUSE_REASONS}
                className="min-h-[44px]"
              />
              <Select
                id="pause-treatment"
                name="proposedTreatment"
                label="Proposed Billing Treatment"
                value={pauseTreatment}
                onChange={(e) => setPauseTreatment(e.target.value)}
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
                checked={pauseEngineRunning}
                onChange={(e) => setPauseEngineRunning(e.target.checked)}
                className="h-5 w-5 accent-primary"
              />
              <span>
                Engine remained running during pause (prevents double-deduction from meter hours)
              </span>
            </label>

            {/* Equipment Breakdown Sub-Form */}
            {isBreakdown && (
              <div className="rounded-btn border border-danger/30 bg-[#fef2f2]/60 p-4 space-y-3">
                <div className="flex items-start gap-2 text-[13px] text-ink">
                  <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
                  <p>
                    <strong>Equipment Breakdown Details:</strong> Opens a downtime record, reports
                    directly to Rohit&apos;s repair service, blocks the machine, alerts Mechanics,
                    and sets this job to <strong>INTERRUPTED</strong> while preserving completed
                    work.
                  </p>
                </div>

                <Select
                  id="brk-equipment"
                  name="brkEquipmentId"
                  label="Affected Equipment"
                  value={activeEqId}
                  onChange={(e) => setSelectedEqId(e.target.value)}
                  options={eqOptions}
                  className="min-h-[44px]"
                />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select
                    id="brk-category"
                    name="category"
                    label="Breakdown Category"
                    value={brkCategory}
                    onChange={(e) => setBrkCategory(e.target.value)}
                    options={BREAKDOWN_CATEGORIES}
                    className="min-h-[44px]"
                  />
                  <Select
                    id="brk-severity"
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
                    id="brk-meter"
                    name="currentMeterReading"
                    label="Current Engine Meter (hrs)"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0"
                    value={brkMeterReading}
                    onChange={(e) => setBrkMeterReading(e.target.value)}
                    className="min-h-[44px]"
                  />
                  <Input
                    id="brk-acres"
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
                  id="brk-location"
                  name="locationText"
                  label="Field Location Reference"
                  value={brkLocationText}
                  onChange={(e) => setBrkLocationText(e.target.value)}
                  placeholder={`${job.villageNameSnapshot} — ${job.fieldNameSnapshot}`}
                  className="min-h-[44px]"
                />

                <Textarea
                  id="brk-description"
                  name="description"
                  label="Breakdown Description"
                  required
                  value={brkDescription}
                  onChange={(e) => setBrkDescription(e.target.value)}
                  placeholder="e.g., Main combine harvester belt snapped mid-field..."
                />

                <Textarea
                  id="brk-remaining"
                  name="remainingWorkNotes"
                  label="Remaining Work Notes (for replacement machine segment)"
                  value={brkRemainingNotes}
                  onChange={(e) => setBrkRemainingNotes(e.target.value)}
                  placeholder="e.g., 3 acres remaining on east plot..."
                />

                <StepPhotoUploader
                  jobId={job.id}
                  label="Breakdown Photo Proof"
                  category="BREAKDOWN_PROOF"
                  caption="Equipment breakdown proof"
                  equipmentId={activeEqId}
                  value={brkPhotoUrl}
                  existingFileName={brkPhotoName}
                  onUploadingChange={trackUpload}
                  onUploaded={(photo) => {
                    setBrkPhotoUrl(photo.fileUrl);
                    setBrkPhotoName(photo.fileName);
                    queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                  }}
                />
              </div>
            )}

            {/* Fuel Refill Sub-Form */}
            {isFuel && (
              <div className="rounded-btn border border-primary/30 bg-secondary/20 p-4 space-y-3">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <Fuel className="h-4 w-4 text-primary" />
                  <span>Fuel Refill Details (Submitted to Rohit&apos;s Fuel Service)</span>
                </div>

                <Select
                  id="fuel-equipment"
                  name="fuelEquipmentId"
                  label="Equipment"
                  value={activeEqId}
                  onChange={(e) => setSelectedEqId(e.target.value)}
                  options={eqOptions}
                  className="min-h-[44px]"
                />

                <div className="grid grid-cols-2 gap-3">
                  <Input
                    id="fuel-liters"
                    name="liters"
                    label="Diesel (Litres)"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="0.1"
                    required
                    value={fuelLiters}
                    onChange={(e) => setFuelLiters(e.target.value)}
                    placeholder="e.g. 25"
                    className="min-h-[44px]"
                  />
                  <Input
                    id="fuel-price"
                    name="pricePerLiter"
                    label="Price / Litre (₹)"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="1"
                    required
                    value={fuelPricePerLiter}
                    onChange={(e) => setFuelPricePerLiter(e.target.value)}
                    className="min-h-[44px]"
                  />
                </div>

                <div className="flex items-center justify-between rounded-btn border border-border bg-white p-3 text-[14px]">
                  <span className="text-muted">Preview Total (Backend authoritative)</span>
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
                    label="Receipt Ref # (Optional)"
                    value={fuelReceiptRef}
                    onChange={(e) => setFuelReceiptRef(e.target.value)}
                    placeholder="Prevents duplicate billing"
                    className="min-h-[44px]"
                  />
                </div>

                <Input
                  id="fuel-meter"
                  name="fuelEngineReading"
                  label="Current Engine Reading (hrs)"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0"
                  value={fuelEngineReading}
                  onChange={(e) => setFuelEngineReading(e.target.value)}
                  className="min-h-[44px]"
                />

                <StepPhotoUploader
                  jobId={job.id}
                  label="Fuel Receipt Photo"
                  category="OTHER"
                  caption="Fuel Receipt"
                  equipmentId={activeEqId}
                  value={fuelReceiptUrl}
                  existingFileName={fuelReceiptName}
                  onUploadingChange={trackUpload}
                  onUploaded={(photo) => {
                    setFuelReceiptUrl(photo.fileUrl);
                    setFuelReceiptName(photo.fileName);
                    queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                  }}
                />
              </div>
            )}

            {/* Supporting Photo for Standard Pause Reasons (e.g., Stuck in Black Soil / Rain) */}
            {!isBreakdown && !isFuel && (
              <StepPhotoUploader
                jobId={job.id}
                label="Pause / Downtime Supporting Photo"
                category="DOWNTIME_PROOF"
                caption={`Pause proof: ${pauseReason}`}
                equipmentId={activeEqId}
                value={pausePhotoUrl}
                existingFileName={pausePhotoName}
                helperText="Recommended for disputes (e.g., tractor stuck in wet black soil or rain)"
                onUploadingChange={trackUpload}
                onUploaded={(photo) => {
                  setPausePhotoUrl(photo.fileUrl);
                  setPausePhotoName(photo.fileName);
                  queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                }}
              />
            )}

            <Textarea
              id="pause-notes"
              name="pauseNotes"
              label="Notes / Reason Details"
              value={pauseNotes}
              onChange={(e) => setPauseNotes(e.target.value)}
              placeholder={
                isBreakdown
                  ? 'Additional downtime remarks (optional)...'
                  : isFuel
                  ? 'Fuel refill remarks (optional)...'
                  : 'e.g., Tractor stuck in wet black soil...'
              }
            />

            {isFuel ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {job.status === 'IN_PROGRESS' && (
                  <Button
                    type="submit"
                    variant="primary"
                    className="min-h-[48px]"
                    icon={Pause}
                    disabled={isBusy}
                    loading={fuelMut.isPending}
                  >
                    Pause Work &amp; Log Fuel
                  </Button>
                )}
                <Button
                  type="button"
                  variant={job.status === 'IN_PROGRESS' ? 'outline' : 'primary'}
                  className={`min-h-[48px] ${job.status === 'IN_PROGRESS' ? '' : 'sm:col-span-2'}`}
                  icon={Fuel}
                  disabled={isBusy}
                  loading={fuelMut.isPending}
                  onClick={() => {
                    if (!activeEqId || !fuelLiters || Number(fuelLiters) <= 0 || Number(fuelPricePerLiter) <= 0) {
                      toast.error('Select equipment and enter valid litres and price per litre.');
                      return;
                    }
                    fuelMut.mutate({ alsoPause: false });
                  }}
                >
                  Log Fuel Only (Without Pausing)
                </Button>
              </div>
            ) : (
              <Button
                type="submit"
                variant={isBreakdown ? 'danger' : 'primary'}
                className="w-full min-h-[48px]"
                icon={isBreakdown ? Wrench : Pause}
                disabled={isBusy || (!isBreakdown && job.status !== 'IN_PROGRESS')}
                loading={pauseSimpleMut.isPending || pauseBreakdownMut.isPending}
              >
                {isBreakdown
                  ? 'Log Downtime & Report Breakdown'
                  : job.status === 'IN_PROGRESS'
                  ? 'Pause Work & Start Downtime'
                  : 'Job Must Be IN_PROGRESS to Pause'}
              </Button>
            )}
          </form>

          {/* Collapsible Backfill Past Downtime Interval */}
          <div className="rounded-card border border-border bg-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowBackfill((v) => !v)}
              className="flex w-full min-h-[48px] items-center justify-between px-4 py-3 text-left text-[14px] font-semibold text-ink hover:bg-app-bg/50"
            >
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-muted" />
                Log a Past Completed Downtime Window (Backfill)
              </span>
              {showBackfill ? (
                <ChevronUp className="h-4 w-4 text-muted" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted" />
              )}
            </button>
            {showBackfill && (
              <form
                onSubmit={handleBackfillSubmit}
                className="border-t border-border p-card space-y-3"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    id="bf-start"
                    label="Start Time"
                    type="datetime-local"
                    required
                    value={bfStartTime}
                    onChange={(e) => setBfStartTime(e.target.value)}
                    className="min-h-[44px]"
                  />
                  <Input
                    id="bf-end"
                    label="End Time"
                    type="datetime-local"
                    required
                    value={bfEndTime}
                    onChange={(e) => setBfEndTime(e.target.value)}
                    className="min-h-[44px]"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select
                    id="bf-reason"
                    label="Reason"
                    value={bfReason}
                    onChange={(e) => setBfReason(e.target.value)}
                    options={PAUSE_REASONS}
                    className="min-h-[44px]"
                  />
                  <Select
                    id="bf-treatment"
                    label="Proposed Treatment"
                    value={bfTreatment}
                    onChange={(e) => setBfTreatment(e.target.value)}
                    options={[
                      { value: 'NON_BILLABLE', label: 'Non-Billable' },
                      { value: 'BILLABLE', label: 'Billable' },
                      { value: 'PARTIAL', label: 'Partial / Review' },
                    ]}
                    className="min-h-[44px]"
                  />
                </div>
                <label className="flex items-center gap-2 text-[13px] text-ink">
                  <input
                    type="checkbox"
                    checked={bfEngineRunning}
                    onChange={(e) => setBfEngineRunning(e.target.checked)}
                    className="h-5 w-5 accent-primary"
                  />
                  <span>Engine was running during this interval</span>
                </label>
                <Textarea
                  id="bf-notes"
                  label="Notes"
                  value={bfNotes}
                  onChange={(e) => setBfNotes(e.target.value)}
                  placeholder="Describe the missed downtime window..."
                />
                <Button
                  type="submit"
                  variant="outline"
                  className="w-full min-h-[44px]"
                  loading={backfillMut.isPending}
                >
                  Save Past Downtime Record
                </Button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Step 5: Resume Work -> Photo Proof */}
      {activeStep === 'resume' && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-primary" />
            <h3 className="text-[16px] font-semibold text-ink">
              Step 5: Resume Work (Photo Proof)
            </h3>
          </div>

          {job.status === 'PAUSED' || job.status === 'INTERRUPTED' ? (
            <>
              {activePause && (
                <div className="rounded-btn border border-warning/40 bg-[#fffbeb] p-3.5 text-[13px] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      Active Pause: {humanizeEnum(activePause.reason)}
                    </span>
                    <StatusBadge status={activePause.approvalStatus} />
                  </div>
                  <p className="text-[12px] text-muted">
                    Started: {formatDateTimeIST(activePause.startTime)} · Engine Running:{' '}
                    <strong>{activePause.engineRunning ? 'Yes' : 'No'}</strong> · Treatment:{' '}
                    <strong>{humanizeEnum(activePause.proposedTreatment)}</strong>
                  </p>
                  {activePause.notes && <p className="text-[12px] text-ink">{activePause.notes}</p>}
                </div>
              )}

              {job.status === 'INTERRUPTED' && (
                <div className="rounded-btn border border-danger/30 bg-[#fef2f2] p-3.5 text-[13px] space-y-2">
                  <p className="font-semibold text-danger">Job Interrupted — Safety Approval Required</p>
                  <p className="text-ink">
                    {job.interruptionReason || 'Interrupted due to machine breakdown.'}
                  </p>
                  <p className="text-[12px] text-muted">
                    Resuming verifies equipment safety approval with Rohit&apos;s repair module
                    before starting a new execution segment.
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
                    <Input
                      id="seg-auth-ref"
                      label="Authorization / Replacement Ref (Optional)"
                      value={segAuthRef}
                      onChange={(e) => setSegAuthRef(e.target.value)}
                      placeholder="e.g., Udit approval # or repair code"
                      className="min-h-[44px]"
                    />
                    <Input
                      id="seg-start-meter"
                      label="Resuming Machine Start Meter (hrs)"
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="0"
                      value={segStartMeter}
                      onChange={(e) => setSegStartMeter(e.target.value)}
                      className="min-h-[44px]"
                    />
                  </div>
                </div>
              )}

              <StepPhotoUploader
                jobId={job.id}
                label="Resuming Work Photo Proof"
                category="DOWNTIME_PROOF"
                caption="Work resumed photo proof"
                equipmentId={activeEqId}
                required
                value={resumePhotoUrl}
                existingFileName={resumePhotoName}
                helperText="Take a clear photo showing the machine/field ready to resume work"
                onUploadingChange={trackUpload}
                onUploaded={(photo) => {
                  setResumePhotoUrl(photo.fileUrl);
                  setResumePhotoName(photo.fileName);
                  queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                }}
              />

              <label className="flex items-start gap-2.5 rounded-btn border border-border bg-app-bg p-3 text-[13px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={equipSafeConfirmed}
                  onChange={(e) => setEquipSafeConfirmed(e.target.checked)}
                  className="mt-0.5 h-5 w-5 accent-primary"
                />
                <span>
                  I confirmed the equipment condition is safe and the field is ready to resume
                  operation.
                </span>
              </label>

              <Textarea
                id="resume-notes"
                name="resumeNotes"
                label="Resume Notes (Optional)"
                value={resumeNotes}
                onChange={(e) => setResumeNotes(e.target.value)}
                placeholder="e.g., Tractor pulled free from wet black soil, resuming pass..."
              />

              <Button
                variant="primary"
                className="w-full min-h-[48px]"
                icon={Play}
                disabled={isBusy}
                loading={resumePauseMut.isPending || resumeSegMut.isPending}
                onClick={handleResumeSubmit}
              >
                {job.status === 'INTERRUPTED'
                  ? 'Confirm Photo & Resume New Segment'
                  : 'Confirm Photo & Resume Work'}
              </Button>
            </>
          ) : (
            <p className="text-[13px] text-muted">
              No active pause or interruption on this job right now. Use Step 4 to pause work if
              needed.
            </p>
          )}
        </div>
      )}

      {/* Step 6: Finish Work -> Completed Photo + End Meter Photo + Input + Final Area */}
      {activeStep === 'finish' && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-primary" />
            <h3 className="text-[16px] font-semibold text-ink">
              Step 6: Finish Work (Completion &amp; End Meter)
            </h3>
          </div>

          {activePause && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-warning/40 bg-[#fffbeb] p-3 text-[13px] text-[#92400e]">
              <p>
                <strong>Open pause detected:</strong> Resume work in Step 5 to close the active
                downtime before submitting for farmer verification.
              </p>
              <Button size="sm" variant="outline" onClick={() => handleSelectStep('resume')}>
                Go to Step 5 (Resume)
              </Button>
            </div>
          )}

          {job.status === 'IN_PROGRESS' ? (
            <>
              {/* Work Completed Photo */}
              <div className="rounded-btn border border-border bg-app-bg/50 p-3.5 space-y-3">
                <StepPhotoUploader
                  jobId={job.id}
                  label="Work Completed Field Photo"
                  category="FIELD_COMPLETION"
                  caption="Completed field work photo"
                  equipmentId={activeEqId}
                  required
                  value={completionPhotoUrl}
                  existingFileName={completionPhotoName}
                  onUploadingChange={trackUpload}
                  onUploaded={(photo) => {
                    setCompletionPhotoUrl(photo.fileUrl);
                    setCompletionPhotoName(photo.fileName);
                    queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                  }}
                />
              </div>

              {/* Ending Meter Reading + Photo */}
              {activeEqId && (
                <div className="rounded-btn border border-border bg-app-bg/50 p-3.5 space-y-3">
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                    <Gauge className="h-4 w-4 text-primary" />
                    <span>Ending Engine-Hour Meter</span>
                  </div>

                  <Select
                    id="finish-equipment"
                    name="finishEquipmentId"
                    label="Equipment"
                    value={activeEqId}
                    onChange={(e) => handleEquipmentChange(e.target.value)}
                    options={eqOptions}
                    className="min-h-[44px]"
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-btn border border-border bg-white p-2.5 text-[13px]">
                      <p className="text-[11px] text-muted">Start Meter (Step 3)</p>
                      <p className="text-[16px] font-semibold text-ink">
                        {effectiveStartMeter != null ? `${effectiveStartMeter} hrs` : '—'}
                      </p>
                    </div>
                    <Input
                      id="end-meter-input"
                      name="endReading"
                      label="End Meter Reading (hrs)"
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min={effectiveStartMeter ?? 0}
                      required
                      value={endReading}
                      onChange={(e) => setEndReading(e.target.value)}
                      placeholder={
                        effectiveStartMeter != null
                          ? `>= ${effectiveStartMeter}`
                          : 'e.g. 1255'
                      }
                      className="min-h-[44px]"
                    />
                  </div>

                  {liveEngineUsage != null && (
                    <div
                      className={`rounded-btn border p-2.5 text-[13px] flex items-center justify-between ${
                        liveEngineUsage >= 0
                          ? 'border-primary/25 bg-secondary/30 text-ink'
                          : 'border-danger/30 bg-[#fef2f2] text-danger'
                      }`}
                    >
                      <span>Engine Usage (End − Start)</span>
                      <strong>
                        {liveEngineUsage >= 0
                          ? `${liveEngineUsage.toFixed(2)} hrs`
                          : 'Invalid (less than start!)'}
                      </strong>
                    </div>
                  )}

                  <StepPhotoUploader
                    jobId={job.id}
                    label="End Meter Reading Photo"
                    category="METER_END"
                    caption="End engine meter reading photo"
                    equipmentId={activeEqId}
                    required
                    value={endMeterPhotoUrl}
                    existingFileName={endMeterPhotoName}
                    onUploadingChange={trackUpload}
                    onUploaded={(photo) => {
                      setEndMeterPhotoUrl(photo.fileUrl);
                      setEndMeterPhotoName(photo.fileName);
                      queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
                    }}
                  />
                </div>
              )}

              {/* Final Completed Area */}
              <div className="rounded-btn border border-border bg-app-bg/50 p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <Ruler className="h-4 w-4 text-primary" />
                  <span>Final Actual Completed Area</span>
                </div>
                <Input
                  id="final-area-input"
                  name="finalAcres"
                  label="Final Completed Area (Acres)"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  required
                  value={finalAcres}
                  onChange={(e) => setFinalAcres(e.target.value)}
                  placeholder={`e.g. ${job.estimatedAcres || '3.0'}`}
                  className="min-h-[44px]"
                />
                {finalNeedsReason && (
                  <div className="rounded-btn border border-warning/40 bg-[#fffbeb] p-3 space-y-2">
                    <p className="text-[12px] font-semibold text-[#92400e]">
                      Final area differs by {finalDiscPct.toFixed(1)}% from booking estimate —
                      explanation required.
                    </p>
                    <Textarea
                      id="final-area-reason"
                      name="finalDiscrepancyReason"
                      label="Discrepancy Explanation"
                      required
                      value={finalDiscrepancyReason}
                      onChange={(e) => setFinalDiscrepancyReason(e.target.value)}
                      placeholder="Explain difference between estimate and final worked area..."
                    />
                  </div>
                )}
              </div>

              <Textarea
                id="finish-notes"
                name="finishNotes"
                label="Final Condition / Completion Notes (Optional)"
                value={finishNotes}
                onChange={(e) => setFinishNotes(e.target.value)}
                placeholder="Any notes on finished field, equipment condition, or pending follow-up..."
              />

              {hours && (
                <div className="rounded-btn border border-primary/25 bg-secondary/25 p-3 text-[13px] grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <span>Engine: <strong>{hours.engineHours} hrs</strong></span>
                  <span>Downtime: <strong>{hours.approvedNonBillableDowntimeHrs} hrs</strong></span>
                  <span>Billable: <strong>{hours.approvedBillableHours} hrs</strong></span>
                  <span>Est. Charge: <strong>{formatINRPrecise(hours.expectedChargeAmount)}</strong></span>
                </div>
              )}

              <Button
                variant="primary"
                className="w-full min-h-[48px]"
                icon={CheckCircle2}
                disabled={isBusy || Boolean(activePause)}
                loading={finishWorkMut.isPending}
                onClick={handleFinishSubmit}
              >
                Finish Work &amp; Submit for Farmer Verification
              </Button>
            </>
          ) : ['PENDING_VERIFICATION', 'COMPLETED'].includes(job.status) ? (
            <div className="rounded-btn border border-success/30 bg-[#f0fdf4] p-3.5 text-[13px] space-y-2 text-[#166534]">
              <p className="font-semibold">Work finished &amp; submitted for verification.</p>
              <Link to={`/operator/jobs/${job.id}/verification`}>
                <Button variant="primary" size="sm" icon={ArrowRight} className="min-h-[40px]">
                  Open Farmer Verification
                </Button>
              </Link>
            </div>
          ) : (
            <p className="text-[13px] text-muted">
              Job must be <strong>IN_PROGRESS</strong> to submit final completion readings.
            </p>
          )}
        </div>
      )}

      {/* Next Step Handoff Card when PENDING_VERIFICATION or COMPLETED */}
      {(activeStep === 'handoff' ||
        ['PENDING_VERIFICATION', 'COMPLETED'].includes(job.status)) && (
        <div className="rounded-card border-2 border-primary bg-card p-card flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ClipboardCheck className="h-6 w-6 text-primary shrink-0 mt-0.5" />
            <div>
              <h3 className="text-[16px] font-semibold text-ink">
                {job.status === 'COMPLETED'
                  ? 'Job Completed & Verified'
                  : 'Next Step: Farmer Verification'}
              </h3>
              <p className="text-[13px] text-muted">
                {job.status === 'COMPLETED'
                  ? 'All measurements and photos are locked. Completion event published to Udit, Rohit & Daksh.'
                  : 'Review acres, hours, downtime, photos & expected charge with the farmer to confirm or raise a dispute.'}
              </p>
            </div>
          </div>
          <Link to={`/operator/jobs/${job.id}/verification`}>
            <Button variant="primary" className="min-h-[48px]" icon={ArrowRight}>
              {job.status === 'COMPLETED' ? 'View Verification' : 'Open Verify'}
            </Button>
          </Link>
        </div>
      )}

      {/* Saved Job Records & Evidence (Meters, Areas, Segments, Downtimes, Breakdowns, Fuel, Gallery) */}
      <ExecuteRecordsSection job={job} />

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        onClose={() => setPendingConfirm(null)}
        onConfirm={runPendingConfirm}
        title={pendingConfirm?.title}
        message={pendingConfirm?.message}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        variant={pendingConfirm?.variant || 'primary'}
        loading={anyMutPending}
      />
    </div>
  );
}
