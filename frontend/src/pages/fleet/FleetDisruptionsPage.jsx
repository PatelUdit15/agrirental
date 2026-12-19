import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudRain, AlertTriangle, CheckCircle2, Wheat, Plus } from 'lucide-react';
import { api } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function FleetDisruptionsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState('weather');
  const [rainModal, setRainModal] = useState(false);
  const [rainForm, setRainForm] = useState({
    villageId: '',
    rainfallMm: '110',
    thresholdMm: '100',
    cropType: 'Soybean',
    notes: '',
  });

  const [brkModal, setBrkModal] = useState(false);
  const [brkForm, setBrkForm] = useState({
    equipmentId: '',
    severity: 'HIGH',
    description: '',
    blockedHours: '24',
  });
  const [replacementPreview, setReplacementPreview] = useState(null);

  const { data: weatherData, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['fleet-weather'],
    queryFn: async () => (await api.get('/fleet/weather')).data?.data?.items || [],
  });
  const { data: breakdownsData } = useQuery({
    queryKey: ['fleet-breakdowns'],
    queryFn: async () => (await api.get('/fleet/breakdowns')).data?.data?.items || [],
  });
  const { data: strawData } = useQuery({
    queryKey: ['fleet-straw'],
    queryFn: async () => (await api.get('/fleet/straw-reaper-followups')).data?.data?.items || [],
  });
  const { data: villagesData } = useQuery({
    queryKey: ['fleet-villages'],
    queryFn: async () => (await api.get('/fleet/villages')).data?.data?.items || [],
  });
  const { data: machinesData } = useQuery({
    queryKey: ['fleet-machines'],
    queryFn: async () => (await api.get('/fleet/machines')).data?.data?.items || [],
  });

  const rainMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/fleet/weather/advisory', payload)).data?.data,
    onSuccess: (res) => {
      toast.success(`Advisory ${res.code} (${res.impactLevel}) recorded. Flagged ${res.flagged?.flaggedCount || 0} booking(s).`);
      queryClient.invalidateQueries({ queryKey: ['fleet-weather'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-queue'] });
      setRainModal(false);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const brkMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/fleet/breakdowns/report', payload)).data?.data,
    onSuccess: (res) => {
      setReplacementPreview(res);
      toast.success(`Machine blocked! Affected bookings: ${res.affectedBookings?.length || 0}.`);
      queryClient.invalidateQueries({ queryKey: ['fleet-breakdowns'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-machines'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
      setBrkModal(false);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const resolveBrkMutation = useMutation({
    mutationFn: async (id) => (await api.post(`/fleet/breakdowns/${id}/resolve`)).data,
    onSuccess: () => {
      toast.success('Breakdown cleared & machine restored to AVAILABLE.');
      queryClient.invalidateQueries({ queryKey: ['fleet-breakdowns'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-machines'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const weather = weatherData || [];
  const breakdowns = breakdownsData || [];
  const straw = strawData || [];
  const villages = villagesData || [];
  const machines = machinesData || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rain Advisories, Breakdowns & Straw Reaper"
        subtitle="Dynamic 100 mm rainfall rescheduling, instant breakdown blocking with replacements, and linked follow-ups"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={CloudRain} onClick={() => setRainModal(true)}>
              Log Rainfall Advisory
            </Button>
            <Button variant="danger" icon={AlertTriangle} onClick={() => setBrkModal(true)}>
              Report Breakdown &amp; Block
            </Button>
          </div>
        }
      />

      {replacementPreview?.replacementSuggestions?.length > 0 && (
        <div className="rounded-card border border-primary/30 bg-secondary/40 p-4 space-y-2 text-[13px]">
          <p className="font-semibold text-ink">Replacement Suggestions Generated:</p>
          {replacementPreview.replacementSuggestions.map((s) => (
            <p key={s.bookingId}>
              <strong>{s.bookingCode}:</strong> {s.explanation}
            </p>
          ))}
        </div>
      )}

      <div className="flex gap-2 overflow-x-auto border-b border-border">
        {[
          { id: 'weather', label: `Rain Advisories (${weather.length})`, icon: CloudRain },
          { id: 'breakdowns', label: `Breakdowns (${breakdowns.length})`, icon: AlertTriangle },
          { id: 'straw', label: `Straw Reaper Follow-Ups (${straw.length})`, icon: Wheat },
        ].map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setTab(tb.id)}
            className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] font-medium ${
              tab === tb.id ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === 'weather' && (
        weather.length === 0 ? (
          <EmptyState title="No weather advisories yet" description="Log a 100 mm rainfall advisory to trigger dynamic rescheduling." icon={CloudRain} />
        ) : (
          <div className="space-y-3">
            {weather.map((w) => (
              <div key={w.id} className="rounded-card border border-border bg-card p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[15px] font-semibold text-ink">
                    {w.villageName} — {w.rainfallMm} mm / {w.thresholdMm} mm ({w.code})
                  </p>
                  <p className="text-[12px] text-muted">
                    {w.cropType || 'All crops'} · {formatDateTimeIST(w.recordedDate)} {w.notes ? `· ${w.notes}` : ''}
                  </p>
                </div>
                <StatusBadge status={w.impactLevel} />
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'breakdowns' && (
        breakdowns.length === 0 ? (
          <EmptyState title="No breakdowns reported" description="Equipment blocks will appear here immediately." icon={CheckCircle2} />
        ) : (
          <div className="space-y-3">
            {breakdowns.map((b) => (
              <div key={b.id} className="rounded-card border border-border bg-card p-5 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[15px] font-semibold text-ink">
                      {b.equipment?.equipmentCode} — {b.equipment?.name}
                    </h3>
                    <StatusBadge status={b.resolvedAt ? 'RESOLVED' : b.severity} />
                  </div>
                  <p className="mt-1 text-[13px] text-ink/80">{b.description}</p>
                  <p className="text-[12px] text-muted">
                    {b.breakdownCode} · Affected bookings: {b.affectedBookingCount} · {formatDateTimeIST(b.reportedAt)}
                  </p>
                </div>
                {!b.resolvedAt && (
                  <Button size="sm" variant="secondary" icon={CheckCircle2} loading={resolveBrkMutation.isPending} onClick={() => resolveBrkMutation.mutate(b.id)}>
                    Clear &amp; Restore Machine
                  </Button>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'straw' && (
        straw.length === 0 ? (
          <EmptyState title="No Straw Reaper follow-ups yet" description="Verified Combine Harvester completions automatically generate linked requests." icon={Wheat} />
        ) : (
          <div className="space-y-3">
            {straw.map((s) => (
              <div key={s.id} className="rounded-card border border-border bg-card p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[15px] font-semibold text-ink">
                    {s.code} {s.childBookingCode ? `→ ${s.childBookingCode}` : ''}
                  </p>
                  <p className="text-[12px] text-muted">
                    {s.farmerName} · {s.fieldName} ({s.villageName}) · {s.actualHarvestedAcres} acres · Harvest: {s.sourceBookingCode}
                  </p>
                  {s.reason && <p className="text-[12px] text-warning">{s.reason}</p>}
                </div>
                <StatusBadge status={s.status} />
              </div>
            ))}
          </div>
        )
      )}

      {/* Rainfall Modal */}
      <Modal open={rainModal} onClose={() => setRainModal(false)} title="Record Rainfall Advisory (Dynamic Rescheduling)" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            rainMutation.mutate({
              ...rainForm,
              rainfallMm: Number(rainForm.rainfallMm),
              thresholdMm: Number(rainForm.thresholdMm),
              autoFlagBookings: true,
            });
          }}
          className="space-y-4"
        >
          <Select label="Village" required value={rainForm.villageId} onChange={(e) => setRainForm({ ...rainForm, villageId: e.target.value })} placeholder="Select village" options={villages.map((v) => ({ value: v.id, label: v.name }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Rainfall (mm)" type="number" required value={rainForm.rainfallMm} onChange={(e) => setRainForm({ ...rainForm, rainfallMm: e.target.value })} />
            <Input label="Threshold (mm)" type="number" required value={rainForm.thresholdMm} onChange={(e) => setRainForm({ ...rainForm, thresholdMm: e.target.value })} />
          </div>
          <Input label="Crop Type" value={rainForm.cropType} onChange={(e) => setRainForm({ ...rainForm, cropType: e.target.value })} />
          <Textarea label="Advisory Notes" rows={2} value={rainForm.notes} onChange={(e) => setRainForm({ ...rainForm, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRainModal(false)}>Cancel</Button>
            <Button type="submit" loading={rainMutation.isPending}>Record &amp; Flag Bookings</Button>
          </div>
        </form>
      </Modal>

      {/* Breakdown Modal */}
      <Modal open={brkModal} onClose={() => setBrkModal(false)} title="Report Breakdown & Immediately Block Machine" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            brkMutation.mutate({ ...brkForm, blockedHours: Number(brkForm.blockedHours) });
          }}
          className="space-y-4"
        >
          <Select label="Machine" required value={brkForm.equipmentId} onChange={(e) => setBrkForm({ ...brkForm, equipmentId: e.target.value })} placeholder="Select machine" options={machines.map((m) => ({ value: m.id, label: `${m.equipmentCode} — ${m.name}` }))} />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Severity" value={brkForm.severity} onChange={(e) => setBrkForm({ ...brkForm, severity: e.target.value })} options={[{ value: 'LOW', label: 'LOW' }, { value: 'MEDIUM', label: 'MEDIUM' }, { value: 'HIGH', label: 'HIGH' }, { value: 'CRITICAL', label: 'CRITICAL' }]} />
            <Input label="Block Hours" type="number" required value={brkForm.blockedHours} onChange={(e) => setBrkForm({ ...brkForm, blockedHours: e.target.value })} />
          </div>
          <Textarea label="Breakdown Description" required rows={3} value={brkForm.description} onChange={(e) => setBrkForm({ ...brkForm, description: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setBrkModal(false)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={brkMutation.isPending}>Block &amp; Notify Team</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
