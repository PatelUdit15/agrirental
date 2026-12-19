import React, { useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle, ShieldAlert, Eraser } from 'lucide-react';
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
import { extractErrorMessage, formatINRPrecise } from '../../utils/format.js';

export default function OperatorJobVerificationPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canvasRef = useRef(null);
  const [isDrawing, setIsDrawing] = useState(false);

  const [verificationMethod, setVerificationMethod] = useState('ONSCREEN_CONFIRMATION');
  const [farmerNotes, setFarmerNotes] = useState('');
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

  const verifyMut = useMutation({
    mutationFn: (payload) => operatorApi.submitVerification(id, payload),
    onSuccess: (_res, vars) => {
      toast.success(
        vars.status === 'VERIFIED'
          ? 'किसान सत्यापन सुरक्षित किया गया (Verification saved)'
          : 'आपत्ति दर्ज की गई — प्रबंधक को सूचित किया गया'
      );
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const resolveMut = useMutation({
    mutationFn: (payload) => operatorApi.resolveDispute(id, payload),
    onSuccess: () => {
      toast.success('Dispute measurements updated');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const completeMut = useMutation({
    mutationFn: () => operatorApi.completeJob(id, {}),
    onSuccess: () => {
      toast.success('Job completed & completion contract emitted!');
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

  const getSignatureData = () => {
    if (verificationMethod !== 'ONSCREEN_SIGNATURE' || !canvasRef.current) return null;
    return canvasRef.current.toDataURL('image/png');
  };

  const getCanvasPoint = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  };

  const startDraw = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasPoint(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
  };

  const draw = (e) => {
    if (!isDrawing || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasPoint(e);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#172B22';
    ctx.lineTo(x, y);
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
        title={`किसान कार्य सत्यापन · Farmer Verification`}
        subtitle={`${job.jobNumber} · ${job.farmerNameSnapshot}`}
        badge={<StatusBadge status={ver?.status || 'PENDING'} />}
      />

      <OperatorJobNav jobId={job.id} />

      {/* Hindi Summary Card */}
      <div className="rounded-card border-2 border-primary/30 bg-card p-card space-y-4">
        <div className="border-b border-border pb-3">
          <h3 className="text-[18px] font-semibold text-ink">
            धरती एग्री रेंटल्स — कार्य विवरण (Work Summary)
          </h3>
          <p className="text-[13px] text-muted">
            कृपया नीचे दिए गए कार्य और राशि की जांच कर पुष्टि करें।
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-[14px]">
          <div>
            <dt className="text-[12px] text-muted">किसान का नाम (Farmer)</dt>
            <dd className="font-semibold text-ink">{job.farmerNameSnapshot}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">खेत / गाँव (Field)</dt>
            <dd className="font-semibold text-ink">{job.villageNameSnapshot} · {job.fieldNameSnapshot}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">सेवा (Service)</dt>
            <dd className="font-semibold text-ink">{job.rentalServiceName}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">वास्तविक क्षेत्रफल (Actual Acres)</dt>
            <dd className="font-semibold text-ink">{actualArea} एकड़ (acres)</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">बिल योग्य घंटे (Billable Hours)</dt>
            <dd className="font-semibold text-ink">{billableHrs} घंटे</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">स्वीकृत रुकावट (Approved Downtime)</dt>
            <dd className="font-semibold text-ink">{downtimeHrs} घंटे</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">किराया दर (Applied Rate)</dt>
            <dd className="font-semibold text-ink">{formatINRPrecise(job.appliedRateSnapshot)} / {job.billingUnit}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">अनुमानित किराया (Expected Charge)</dt>
            <dd className="text-[18px] font-bold text-primary">{formatINRPrecise(expectedCharge)}</dd>
          </div>
        </dl>

        {(job.photos || []).length > 0 && (
          <div>
            <p className="mb-2 text-[12px] font-semibold text-muted">
              पूर्ण कार्य के फोटो ({job.photos.length} photos attached)
            </p>
            <div className="flex flex-wrap gap-2">
              {job.photos.map((p) => (
                <span key={p.id} className="rounded-btn border border-border bg-app-bg px-3 py-1.5 text-[12px] text-ink">
                  {p.fileName} ({p.category})
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Verification Actions */}
      {job.status !== 'COMPLETED' && (
        <div className="rounded-card border border-border bg-card p-card space-y-4">
          <Select
            label="सत्यापन का तरीका (Verification Method)"
            value={verificationMethod}
            onChange={(e) => setVerificationMethod(e.target.value)}
            options={[
              { value: 'ONSCREEN_CONFIRMATION', label: 'ऑन-स्क्रीन पुष्टि (On-Screen Confirmation by Operator Phone)' },
              { value: 'ONSCREEN_SIGNATURE', label: 'किसान के हस्ताक्षर (On-Screen Farmer Signature)' },
              { value: 'FARMER_OTP_SIMULATED', label: 'किसान कोड (Simulated OTP Verification)' },
            ]}
            className="min-h-[44px]"
          />

          <p className="rounded-btn border border-border bg-app-bg p-2.5 text-[12px] text-muted">
            Note: Actual verification method is recorded honestly in the audit trail; operator-entered on-screen confirmation does not independently authenticate farmer identity.
          </p>

          {verificationMethod === 'ONSCREEN_SIGNATURE' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-ink">Farmer Signature Pad (यहाँ हस्ताक्षर करें)</span>
                <Button size="sm" variant="ghost" icon={Eraser} onClick={clearCanvas}>Clear</Button>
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
            label="टिप्पणी (Verification Notes)"
            value={farmerNotes}
            onChange={(e) => setFarmerNotes(e.target.value)}
            placeholder="Optional farmer feedback..."
          />

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={CheckCircle2}
              loading={verifyMut.isPending}
              onClick={() =>
                verifyMut.mutate({
                  status: 'VERIFIED',
                  verificationMethod,
                  farmerSignatureData: getSignatureData(),
                  verificationNotes: farmerNotes || 'Confirmed on operator device',
                })
              }
            >
              हाँ, कार्य सही है (Verify Work)
            </Button>

            {ver?.status === 'VERIFIED' && (
              <Button
                variant="secondary"
                className="min-h-[48px]"
                icon={CheckCircle2}
                onClick={() => setShowCompleteConfirm(true)}
              >
                Complete Job & Emit Billing Data
              </Button>
            )}
          </div>

          {/* Dispute submission */}
          <div className="border-t border-border pt-3 space-y-2">
            <Textarea
              label="यदि किसान असहमत हैं, तो कारण लिखें (Dispute Reason)"
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              placeholder="e.g., Farmer disputes actual acreage or downtime hours..."
            />
            <Button
              variant="danger"
              className="w-full min-h-[44px]"
              icon={AlertTriangle}
              disabled={!disputeReason.trim()}
              loading={verifyMut.isPending}
              onClick={() =>
                verifyMut.mutate({
                  status: 'DISPUTED',
                  disputeReason: disputeReason.trim(),
                })
              }
            >
              आपत्ति दर्ज करें (Report Farmer Dispute)
            </Button>
          </div>
        </div>
      )}

      {/* Manager Dispute Resolution (Fleet Manager / Super Admin only) */}
      {(ver?.status === 'DISPUTED' || ver?.status === 'MANAGER_REVIEW_REQUIRED') && (
        <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card space-y-3">
          <div className="flex items-center gap-2 text-danger">
            <ShieldAlert className="h-5 w-5" />
            <h3 className="text-[15px] font-semibold">Dispute Flagged — Manager Review Required</h3>
          </div>
          {ver.disputeReason && <p className="text-[13px] text-ink">Dispute Reason: {ver.disputeReason}</p>}
          {canReview ? (
            <div className="space-y-3 rounded-btn bg-white p-3.5 border border-border">
              <div className="grid grid-cols-2 gap-3">
                <Input label="Corrected Actual Acres" type="number" step="0.01" value={corrArea} onChange={(e) => setCorrArea(e.target.value)} />
                <Input label="Corrected Billable Hours" type="number" step="0.1" value={corrBillable} onChange={(e) => setCorrBillable(e.target.value)} />
              </div>
              <Textarea label="Manager Correction Notes" required value={corrNotes} onChange={(e) => setCorrNotes(e.target.value)} />
              <label className="flex items-center gap-2 text-[13px] text-ink">
                <input type="checkbox" checked={requireRenewed} onChange={(e) => setRequireRenewed(e.target.checked)} className="h-4 w-4 accent-primary" />
                <span>Require renewed farmer confirmation after correction</span>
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
                Apply Manager Correction
              </Button>
            </div>
          ) : (
            <p className="text-[12px] text-muted">
              Operators cannot approve their own disputed measurements. Please wait for the Fleet Manager to review.
            </p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={showCompleteConfirm}
        onClose={() => setShowCompleteConfirm(false)}
        onConfirm={() => completeMut.mutate()}
        title="Complete & Finalize Job?"
        message="This marks the job COMPLETED, locks verified measurements, and sends the completion event to Billing, Fleet, and Payroll."
        confirmLabel="Complete Job"
        loading={completeMut.isPending}
      />
    </div>
  );
}
