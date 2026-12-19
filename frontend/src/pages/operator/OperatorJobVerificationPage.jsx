import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Eraser,
  KeyRound,
  Send,
  Copy,
  Check,
  Clock,
  Lock,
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
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { MediaPreview } from '../../modules/operator/components/MediaPreview.jsx';
import {
  extractErrorMessage,
  formatDateTimeIST,
  formatINRPrecise,
} from '../../utils/format.js';

const DISPUTE_CATS = [
  { value: 'INCORRECT_ACREAGE', label: 'Incorrect Acreage' },
  { value: 'INCORRECT_HOURS', label: 'Incorrect Working Hours' },
  { value: 'INCORRECT_DOWNTIME', label: 'Incorrect Downtime' },
  { value: 'INCOMPLETE_WORK', label: 'Incomplete Field Work' },
  { value: 'INCORRECT_RATE', label: 'Incorrect Rental Rate' },
  { value: 'POOR_QUALITY', label: 'Poor Work Quality' },
  { value: 'OTHER', label: 'Other Reason' },
];

export default function OperatorJobVerificationPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canvasRef = useRef(null);
  const [isDrawing, setIsDrawing] = useState(false);

  // Default to Company-Issued OTP verification
  const [verificationMethod, setVerificationMethod] = useState('FARMER_OTP_SIMULATED');
  const [otpInput, setOtpInput] = useState('');
  const [issuedOtpForManager, setIssuedOtpForManager] = useState('');
  const [copiedOtp, setCopiedOtp] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);

  const [farmerNotes, setFarmerNotes] = useState('');
  const [disputeCategory, setDisputeCategory] = useState('INCORRECT_ACREAGE');
  const [disputeReason, setDisputeReason] = useState('');
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);

  // Manager dispute resolution state
  const [corrArea, setCorrArea] = useState('');
  const [corrBillable, setCorrBillable] = useState('');
  const [corrNotes, setCorrNotes] = useState('');
  const [requireRenewed, setRequireRenewed] = useState(true);

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const otpStatus = job?.verification?.otpStatus;

  // Keep live 30s resend cooldown countdown synced with server
  useEffect(() => {
    const endsAt = otpStatus?.cooldownEndsAt;
    if (!endsAt) {
      setCooldownSec(0);
      return;
    }
    const updateTimer = () => {
      const rem = Math.max(0, Math.ceil((new Date(endsAt).getTime() - Date.now()) / 1000));
      setCooldownSec(rem);
    };
    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [otpStatus?.cooldownEndsAt]);

  const requestOtpMut = useMutation({
    mutationFn: () => operatorApi.requestVerificationOtp(id, { channel: 'IN_APP_COMPANY' }),
    onSuccess: (res) => {
      if (res?.issuedOtp) {
        setIssuedOtpForManager(res.issuedOtp);
        toast.success('OTP generated. Share it with the farmer or operator when satisfied.');
      } else {
        toast.success(
          'OTP request sent to the company office. It will be shared once the farmer is satisfied.'
        );
      }
      setOtpInput('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const verifyMut = useMutation({
    mutationFn: (payload) => operatorApi.submitVerification(id, payload),
    onSuccess: (_res, vars) => {
      if (vars.status === 'VERIFIED') {
        toast.success('Work verified successfully!');
        setOtpInput('');
        setIssuedOtpForManager('');
      } else {
        toast.success('Dispute recorded — Fleet Manager has been notified.');
      }
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => {
      toast.error(extractErrorMessage(err));
      queryClient.invalidateQueries({ queryKey: ['operator', 'job', id] });
    },
  });

  const resolveMut = useMutation({
    mutationFn: (payload) => operatorApi.resolveDispute(id, payload),
    onSuccess: () => {
      toast.success('Dispute reviewed and corrected measurement version saved.');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const completeMut = useMutation({
    mutationFn: () => operatorApi.completeJob(id, {}),
    onSuccess: () => {
      toast.success('Job completed and completion event sent!');
      setShowCompleteConfirm(false);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
      navigate('/operator/dashboard');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const hours = job.approvedWorkHours?.[0];
  const latestArea = job.areaMeasurements?.[0];
  const ver = job.verification;
  const actualArea = ver?.actualAreaAcres ?? latestArea?.actualAreaAcres ?? job.estimatedAcres;
  const billableHrs = ver?.approvedBillableHours ?? hours?.approvedBillableHours ?? '0.000';
  const downtimeHrs = ver?.approvedDowntimeHours ?? hours?.approvedNonBillableDowntimeHrs ?? '0.000';
  const expectedCharge = ver?.expectedChargeAmount ?? hours?.expectedChargeAmount ?? '0.00';
  const canReview = user?.role === 'FLEET_MANAGER' || user?.role === 'SUPER_ADMIN';
  const canExecute = user?.role === 'OPERATOR' || user?.role === 'SUPER_ADMIN';
  const startMeter = job.meterReadings?.[0]?.startReading ?? '—';
  const endMeter = job.meterReadings?.[0]?.endReading ?? '—';
  const engineHrs = hours?.engineHours ?? '0.000';
  const isOtpMode = verificationMethod === 'FARMER_OTP_SIMULATED';
  const isDisputed = ver?.status === 'DISPUTED' || ver?.status === 'MANAGER_REVIEW_REQUIRED';
  const isVerified = ver?.status === 'VERIFIED';

  const getSignatureData = () => {
    if (verificationMethod !== 'ONSCREEN_SIGNATURE' || !canvasRef.current) return null;
    return canvasRef.current.toDataURL('image/png');
  };

  const handleCopyOtp = async () => {
    try {
      await navigator.clipboard.writeText(issuedOtpForManager);
      setCopiedOtp(true);
      toast.success('OTP copied');
      setTimeout(() => setCopiedOtp(false), 2000);
    } catch {
      toast.error('Copy failed — please read the OTP manually.');
    }
  };

  const handleVerifySubmit = () => {
    if (isOtpMode) {
      const code = otpInput.trim();
      if (!/^\d{6}$/.test(code)) {
        toast.error('Please enter the 6-digit verification OTP.');
        return;
      }
      verifyMut.mutate({
        status: 'VERIFIED',
        verificationMethod: 'FARMER_OTP_SIMULATED',
        verificationCode: code,
        farmerAcknowledged: true,
        verificationNotes: farmerNotes || 'Verified using 6-digit verification OTP',
      });
      return;
    }

    verifyMut.mutate({
      status: 'VERIFIED',
      verificationMethod,
      farmerAcknowledged: true,
      farmerSignatureData: getSignatureData(),
      verificationNotes: farmerNotes || 'Confirmed on operator device',
    });
  };

  const startDraw = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    ctx.beginPath();
    ctx.moveTo(clientX - rect.left, clientY - rect.top);
    setIsDrawing(true);
  };

  const draw = (e) => {
    if (!isDrawing || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#172B22';
    ctx.lineTo(clientX - rect.left, clientY - rect.top);
    ctx.stroke();
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Farmer Work Verification"
        subtitle={`${job.jobNumber} · Version v${ver?.measurementVersion || 1}`}
        badge={<StatusBadge status={ver?.status || 'PENDING'} />}
      />

      <OperatorJobNav jobId={job.id} />

      {/* Summary Card */}
      <div className="rounded-card border-2 border-primary/30 bg-card p-card space-y-4">
        <div className="border-b border-border pb-3">
          <h3 className="text-[18px] font-semibold text-ink">
            Work Completed — Dharti Agri Rentals
          </h3>
          <p className="text-[13px] text-muted">
            Please review the work summary below. Once the farmer is satisfied, verify using the
            company-issued OTP or raise a dispute.
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-[14px]">
          <div>
            <dt className="text-[12px] text-muted">Farmer Name</dt>
            <dd className="font-semibold text-ink">{job.farmerNameSnapshot}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Village / Field</dt>
            <dd className="font-semibold text-ink">
              {job.villageNameSnapshot} · {job.fieldNameSnapshot}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Rental Service</dt>
            <dd className="font-semibold text-ink">{job.rentalServiceName}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Registered Field Area</dt>
            <dd className="font-semibold text-ink">
              {job.registeredAreaOriginal || `${job.estimatedAcres} acres`}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Actual Completed Area</dt>
            <dd className="font-semibold text-ink">{actualArea} acres</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Meter Reading (Start → End)</dt>
            <dd className="font-semibold text-ink">
              {startMeter} → {endMeter}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Engine Hours</dt>
            <dd className="font-semibold text-ink">{engineHrs} hrs</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Non-Billable Downtime</dt>
            <dd className="font-semibold text-ink">{downtimeHrs} hrs</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Billable Hours</dt>
            <dd className="font-semibold text-primary">{billableHrs} hrs</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Expected Charge</dt>
            <dd className="text-[18px] font-bold text-primary">
              {formatINRPrecise(expectedCharge)}
            </dd>
          </div>
        </dl>

        {(job.photos || []).length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {job.photos.map((p) => (
              <div
                key={p.id}
                className="rounded-btn border border-border bg-app-bg p-2 text-[12px] text-ink space-y-1.5"
              >
                <MediaPreview
                  url={p.fileUrl}
                  fileName={p.fileName}
                  mimeType={p.mimeType}
                  className="h-24 w-full object-cover"
                />
                <p className="truncate font-medium">
                  {p.caption || p.fileName}
                  {p.isLockedAfterVerification ? ' 🔒' : ''}
                </p>
                <p className="text-[11px] text-muted">{p.category}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Already Verified Banner */}
      {isVerified && job.status !== 'COMPLETED' && (
        <div className="rounded-card border-2 border-success/40 bg-[#f0fdf4] p-card flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 text-[#166534]">
            <p className="flex items-center gap-2 text-[15px] font-semibold">
              <CheckCircle2 className="h-5 w-5" />
              Work Verified
            </p>
            <p className="text-[12px]">
              Method: <strong>{ver.verificationMethod}</strong>
              {ver.verifiedAt ? ` · ${formatDateTimeIST(ver.verifiedAt)}` : ''} — Evidence photos
              are now locked.
            </p>
          </div>
          {canExecute && (
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={CheckCircle2}
              onClick={() => setShowCompleteConfirm(true)}
            >
              Complete Job &amp; Release Billing Data
            </Button>
          )}
        </div>
      )}

      {/* Verification Controls */}
      {job.status !== 'COMPLETED' && !isVerified && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <Select
            id="verification-method"
            label="Verification Method"
            value={verificationMethod}
            onChange={(e) => setVerificationMethod(e.target.value)}
            options={[
              {
                value: 'FARMER_OTP_SIMULATED',
                label: 'Company-Issued Verification OTP (Recommended)',
              },
              {
                value: 'ONSCREEN_SIGNATURE',
                label: 'On-Screen Farmer Signature (Fallback)',
              },
              {
                value: 'ONSCREEN_CONFIRMATION',
                label: 'On-Screen Confirmation (Fallback)',
              },
            ]}
            className="min-h-[44px]"
          />

          {/* Company-Issued OTP Flow */}
          {isOtpMode && (
            <div className="rounded-btn border-2 border-primary/25 bg-secondary/15 p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5 text-primary shrink-0" />
                  <div>
                    <h4 className="text-[15px] font-semibold text-ink">
                      Company Verification OTP
                    </h4>
                    <p className="text-[12px] text-muted">
                      1) Request OTP → 2) Farmer confirms satisfaction → 3) Company shares 6-digit
                      OTP → 4) Enter OTP to verify &amp; finish.
                    </p>
                  </div>
                </div>
                {otpStatus?.hasOtp && (
                  <StatusBadge
                    status={
                      otpStatus.active
                        ? 'LIVE'
                        : otpStatus.locked
                        ? 'DISPUTED'
                        : otpStatus.expired
                        ? 'PENDING'
                        : 'COMPLETED'
                    }
                    label={
                      otpStatus.active
                        ? 'OTP Active'
                        : otpStatus.locked
                        ? 'OTP Locked'
                        : otpStatus.expired
                        ? 'OTP Expired'
                        : 'OTP Used'
                    }
                  />
                )}
              </div>

              {/* Step 1: Request / Generate OTP */}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant={otpStatus?.active ? 'outline' : 'primary'}
                  icon={Send}
                  className="min-h-[46px]"
                  loading={requestOtpMut.isPending}
                  disabled={isDisputed || cooldownSec > 0}
                  onClick={() => requestOtpMut.mutate()}
                >
                  {cooldownSec > 0
                    ? `Resend OTP in ${cooldownSec}s`
                    : canReview
                    ? otpStatus?.active
                      ? 'Generate New OTP'
                      : 'Generate & Share OTP'
                    : otpStatus?.active
                    ? 'Resend OTP Request'
                    : 'Request OTP from Company'}
                </Button>

                {otpStatus?.hasOtp && (
                  <div className="text-[12px] text-muted space-y-0.5">
                    {otpStatus.expiresAt && (
                      <p className="flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {otpStatus.expired
                          ? `Expired at ${formatDateTimeIST(otpStatus.expiresAt)}`
                          : `Valid until ${formatDateTimeIST(otpStatus.expiresAt)}`}
                      </p>
                    )}
                    <p>
                      Remaining attempts:{' '}
                      <strong
                        className={otpStatus.remainingAttempts <= 1 ? 'text-danger' : 'text-ink'}
                      >
                        {otpStatus.remainingAttempts} / {otpStatus.maxAttempts}
                      </strong>
                    </p>
                  </div>
                )}
              </div>

              {isDisputed && (
                <p className="text-[12px] font-medium text-danger">
                  A dispute is pending review. The Fleet Manager must resolve it before a new OTP
                  can be issued.
                </p>
              )}

              {/* Manager / Admin One-Time OTP Display */}
              {canReview && issuedOtpForManager && (
                <div className="rounded-btn border-2 border-success/40 bg-[#f0fdf4] p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase text-[#166534]">
                      Company Office Only — Share After Farmer Satisfaction
                    </p>
                    <p className="mt-1 font-mono text-[28px] font-bold tracking-[0.35em] text-[#166534]">
                      {issuedOtpForManager}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={copiedOtp ? Check : Copy}
                    className="min-h-[40px]"
                    onClick={handleCopyOtp}
                  >
                    {copiedOtp ? 'Copied' : 'Copy OTP'}
                  </Button>
                </div>
              )}

              {/* Operator Security Notice */}
              {!canReview && otpStatus?.active && (
                <div className="rounded-btn border border-border bg-white p-3 text-[12px] text-ink flex items-start gap-2">
                  <Lock className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                  <p>
                    The OTP has been sent to the company office (Fleet Manager / Admin{' '}
                    <strong>Notifications</strong>). Once the farmer confirms satisfaction, enter
                    the 6-digit OTP shared by the company below.
                    <span className="block mt-1 text-muted">
                      Delivery transparency: Company in-app notification is delivered live; SMS log
                      is recorded as <strong>SIMULATED</strong> (no live SMS gateway configured).
                    </span>
                  </p>
                </div>
              )}

              {/* Step 2: Enter 6-digit OTP */}
              {canExecute && (
                <div className="space-y-2 pt-1">
                  <label
                    htmlFor="verification-otp-input"
                    className="block text-[13px] font-semibold text-ink"
                  >
                    Enter 6-Digit Verification OTP
                  </label>
                  <input
                    id="verification-otp-input"
                    name="verificationCode"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="• • • • • •"
                    className="w-full min-h-[54px] rounded-btn border-2 border-border bg-white px-4 text-center font-mono text-[24px] font-bold tracking-[0.4em] text-ink focus:border-primary focus:outline-none"
                  />
                  <p className="text-[11px] text-muted">
                    Testing mode: Master OTP <code>112233</code> is enabled in non-production
                    environments.
                  </p>
                </div>
              )}
            </div>
          )}

          {!isOtpMode && (
            <p className="rounded-btn border border-border bg-app-bg p-2.5 text-[12px] text-muted">
              Transparency note: An operator-controlled checkbox or drawn signature does not
              independently authenticate farmer identity. Prefer <strong>Company-Issued OTP</strong>{' '}
              for customer satisfaction sign-off.
            </p>
          )}

          {verificationMethod === 'ONSCREEN_SIGNATURE' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-ink">Farmer Signature</span>
                <Button size="sm" variant="ghost" icon={Eraser} onClick={clearCanvas}>
                  Clear
                </Button>
              </div>
              <canvas
                ref={canvasRef}
                width={320}
                height={130}
                onMouseDown={startDraw}
                onMouseMove={draw}
                onMouseUp={() => setIsDrawing(false)}
                onMouseLeave={() => setIsDrawing(false)}
                onTouchStart={startDraw}
                onTouchMove={draw}
                onTouchEnd={() => setIsDrawing(false)}
                className="w-full touch-none rounded-btn border border-border bg-white"
              />
            </div>
          )}

          <Textarea
            id="verification-notes"
            label="Verification Notes"
            value={farmerNotes}
            onChange={(e) => setFarmerNotes(e.target.value)}
            placeholder="Optional remarks..."
          />

          {canExecute && (
            <Button
              variant="primary"
              className="w-full min-h-[48px]"
              icon={CheckCircle2}
              loading={verifyMut.isPending}
              disabled={isOtpMode && otpInput.length !== 6}
              onClick={handleVerifySubmit}
            >
              {isOtpMode ? 'Verify OTP & Confirm Work' : 'Confirm Work'}
            </Button>
          )}

          {/* Dispute Form */}
          <div className="border-t border-border pt-3 space-y-2.5">
            <Select
              id="dispute-category"
              label="Dispute Category"
              value={disputeCategory}
              onChange={(e) => setDisputeCategory(e.target.value)}
              options={DISPUTE_CATS}
              className="min-h-[44px]"
            />
            <Textarea
              id="dispute-reason"
              label="Dispute Reason"
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              placeholder="e.g., Farmer says only 2.8 acres were completed..."
            />
            <Button
              variant="danger"
              className="w-full min-h-[44px]"
              icon={AlertTriangle}
              loading={verifyMut.isPending}
              onClick={() => {
                if (disputeReason.trim().length < 3) {
                  toast.error('Please enter a dispute reason.');
                  return;
                }
                verifyMut.mutate({
                  status: 'DISPUTED',
                  disputeCategory,
                  disputeReason,
                });
              }}
            >
              Dispute Measurements
            </Button>
          </div>
        </div>
      )}

      {/* Structured Disputes & Manager Review */}
      {((job.disputes || []).length > 0 || isDisputed) && (
        <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card space-y-3">
          <div className="flex items-center gap-2 text-danger">
            <ShieldAlert className="h-5 w-5" />
            <h3 className="text-[15px] font-semibold">
              Dispute History &amp; Authorized Manager Review
            </h3>
          </div>
          {(job.disputes || []).map((d) => (
            <div
              key={d.id}
              className="rounded-btn border border-danger/20 bg-white p-3 text-[12px]"
            >
              <div className="flex justify-between">
                <strong>
                  {d.disputeCode} · {d.reasonCategory}
                </strong>
                <StatusBadge status={d.status} />
              </div>
              <p className="mt-1 text-ink">{d.description}</p>
              {d.resolutionNotes && (
                <p className="mt-1 text-success">Resolved: {d.resolutionNotes}</p>
              )}
            </div>
          ))}
          {canReview && isDisputed ? (
            <div className="space-y-3 rounded-btn bg-white p-3.5 border border-border">
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Corrected Actual Acres"
                  type="number"
                  step="0.01"
                  value={corrArea}
                  onChange={(e) => setCorrArea(e.target.value)}
                />
                <Input
                  label="Corrected Billable Hours"
                  type="number"
                  step="0.1"
                  value={corrBillable}
                  onChange={(e) => setCorrBillable(e.target.value)}
                />
              </div>
              <Textarea
                label="Manager Correction Notes"
                required
                value={corrNotes}
                onChange={(e) => setCorrNotes(e.target.value)}
              />
              <label className="flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={requireRenewed}
                  onChange={(e) => setRequireRenewed(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Require renewed farmer confirmation (fresh OTP) after correction</span>
              </label>
              <Button
                variant="primary"
                className="min-h-[44px]"
                loading={resolveMut.isPending}
                onClick={() =>
                  resolveMut.mutate({
                    actualAreaAcres: corrArea ? Number(corrArea) : undefined,
                    approvedBillableHours: corrBillable ? Number(corrBillable) : undefined,
                    correctionNotes: corrNotes,
                    requireRenewedConfirmation: requireRenewed,
                  })
                }
              >
                Apply Authorized Correction
              </Button>
            </div>
          ) : !canReview ? (
            <p className="text-[12px] text-muted">
              Operators cannot approve their own disputed measurements. Waiting for Fleet Manager
              review.
            </p>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={showCompleteConfirm}
        onClose={() => setShowCompleteConfirm(false)}
        onConfirm={() => completeMut.mutate()}
        title="Complete & Finalize Verified Job?"
        message="Emits a versioned completion event to Billing (Daksh), Fleet & Straw Reaper follow-up (Udit), and Equipment Meters (Rohit)."
        confirmLabel="Complete Job"
        variant="primary"
        loading={completeMut.isPending}
      />
    </div>
  );
}
