import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Fuel, CheckCircle2 } from 'lucide-react';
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
} from '../../components/shared/index.js';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { extractErrorMessage, formatINRPrecise } from '../../utils/format.js';

export default function OperatorJobFuelPage() {
  const { id } = useParams();
  const toast = useToast();

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const [equipmentId, setEquipmentId] = useState('');
  const [liters, setLiters] = useState('');
  const [pricePerLiter, setPricePerLiter] = useState('90');
  const [engineReading, setEngineReading] = useState('');
  const [notes, setNotes] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [submittedResult, setSubmittedResult] = useState(null);

  const fuelMut = useMutation({
    mutationFn: (payload) => operatorApi.submitFuel(id, payload),
    onSuccess: (res) => {
      setSubmittedResult(res);
      toast.success('Diesel entry submitted to Rohit fuel adapter');
      setLiters('');
      setNotes('');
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
  const computedTotal = Number(liters || 0) * Number(pricePerLiter || 0);

  const handleSubmit = (e) => {
    e.preventDefault();
    fuelMut.mutate({
      equipmentId: activeEqId,
      equipmentCodeSnapshot: activeEq?.equipmentCodeSnapshot,
      equipmentNameSnapshot: activeEq?.equipmentNameSnapshot,
      liters,
      pricePerLiter,
      totalCost: computedTotal,
      engineReading: engineReading === '' ? null : engineReading,
      receiptUrl: receiptUrl || null,
      notes: notes || null,
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Fuel Entry: ${job.jobNumber}`}
        subtitle="Submitted directly through Rohit's Fuel Management interface"
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      <form onSubmit={handleSubmit} className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <Fuel className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Diesel Refill Form</h3>
        </div>

        <Select label="Equipment" value={activeEqId} onChange={(e) => setEquipmentId(e.target.value)} options={eqOptions} className="min-h-[44px]" />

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
            placeholder="e.g. 20"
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
          <span className="text-muted">Calculated Total Amount</span>
          <strong className="text-ink">{formatINRPrecise(computedTotal)}</strong>
        </div>

        <Input
          label="Current Engine Reading (hrs)"
          type="number"
          inputMode="decimal"
          step="0.1"
          min="0"
          value={engineReading}
          onChange={(e) => setEngineReading(e.target.value)}
          className="min-h-[44px]"
        />

        <FileUpload
          label="Fuel Receipt Photo (Optional)"
          onFileSelect={async (file) => {
            try {
              const photo = await operatorApi.uploadPhoto(id, file, { category: 'OTHER', caption: 'Fuel Receipt' });
              setReceiptUrl(photo.fileUrl);
              toast.success('Receipt attached');
            } catch (err) {
              toast.error(extractErrorMessage(err));
            }
          }}
        />

        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Pump location or remarks..." />

        <Button type="submit" variant="primary" className="w-full min-h-[44px]" loading={fuelMut.isPending}>
          Submit Fuel Entry
        </Button>
      </form>

      {submittedResult && (
        <div className="rounded-card border border-success/30 bg-[#f0fdf4] p-card text-[13px] space-y-1">
          <div className="flex items-center gap-2 text-success font-semibold">
            <CheckCircle2 className="h-4 w-4" />
            <span>Fuel Entry Submitted ({submittedResult.adapterMode})</span>
          </div>
          <p className="text-ink">
            {submittedResult.liters} L @ ₹{submittedResult.pricePerLiter} = <strong>₹{submittedResult.totalCost}</strong>
          </p>
          <p className="text-muted">{submittedResult.message}</p>
        </div>
      )}
    </div>
  );
}
