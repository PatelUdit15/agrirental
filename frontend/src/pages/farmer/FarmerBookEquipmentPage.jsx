import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Tractor, Users, CheckCircle2, Info, Plus, Trash2 } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  Input,
  Select,
  Textarea,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatINR, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerBookEquipmentPage() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState('individual');
  const [serviceId, setServiceId] = useState('');
  const [fieldId, setFieldId] = useState('');
  const [cropType, setCropType] = useState('');
  const [estimatedQuantity, setEstimatedQuantity] = useState('');
  const [requestedStart, setRequestedStart] = useState('');
  const [notes, setNotes] = useState('');
  const [estimate, setEstimate] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => `fbk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  // Group booking state
  const [groupId, setGroupId] = useState('');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [groupNotes, setGroupNotes] = useState('');
  const [groupMembers, setGroupMembers] = useState([{ farmerId: '', fieldId: '', estimatedQuantity: '2' }]);

  const { data: servicesData, isLoading: loadingSvc, isError, error, refetch } = useQuery({
    queryKey: ['farmer-services'],
    queryFn: async () => (await api.get('/farmer/services')).data?.data?.items || [],
  });

  const { data: fieldsData } = useQuery({
    queryKey: ['farmer-fields'],
    queryFn: async () => (await api.get('/farmer/fields')).data?.data?.items || [],
  });

  const { data: groupsData } = useQuery({
    queryKey: ['farmer-groups'],
    queryFn: async () => (await api.get('/farmer/groups')).data?.data?.items || [],
  });

  const services = servicesData || [];
  const fields = fieldsData || [];
  const groups = groupsData || [];
  const selectedService = services.find((s) => s.id === serviceId) || null;
  const selectedField = fields.find((f) => f.id === fieldId) || null;
  const selectedGroup = groups.find((g) => g.id === groupId) || null;

  useEffect(() => {
    if (selectedField && !cropType) setCropType(selectedField.cropType || '');
    if (selectedField && selectedService && !estimatedQuantity) {
      if (selectedService.billingUnit === 'PER_ACRE') {
        setEstimatedQuantity(String(selectedField.standardizedAcres || '1'));
      } else if (selectedService.billingUnit === 'PER_HOUR') {
        const prod = selectedService.productivityPerHour || 1;
        setEstimatedQuantity(String(Math.max(1, Number((selectedField.standardizedAcres / prod).toFixed(1)))));
      } else {
        setEstimatedQuantity('1');
      }
    }
  }, [selectedField, selectedService]);

  useEffect(() => {
    if (!serviceId) {
      setEstimate(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.post('/farmer/bookings/estimate', {
          serviceId,
          fieldId: fieldId || undefined,
          estimatedQuantity: estimatedQuantity ? Number(estimatedQuantity) : undefined,
          requestedStart: requestedStart || undefined,
        });
        setEstimate(res.data?.data);
      } catch {
        setEstimate(null);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [serviceId, fieldId, estimatedQuantity, requestedStart]);

  const bookMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/farmer/bookings', payload)).data?.data,
    onSuccess: (res) => {
      toast.success(t('bookingSubmitted'));
      queryClient.invalidateQueries({ queryKey: ['farmer-bookings'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
      setIdempotencyKey(`fbk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      navigate('/farmer/bookings');
      return res;
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const groupBookMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/farmer/bookings/group', payload)).data?.data,
    onSuccess: () => {
      toast.success(t('bookingSubmitted'));
      queryClient.invalidateQueries({ queryKey: ['farmer-bookings'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
      navigate('/farmer/bookings');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const handleIndividualSubmit = (e) => {
    e.preventDefault();
    bookMutation.mutate({
      serviceId,
      fieldId,
      cropType: cropType || null,
      estimatedQuantity: Number(estimatedQuantity),
      requestedStart: new Date(requestedStart).toISOString(),
      notes: notes || null,
      idempotencyKey,
    });
  };

  const handleGroupSubmit = (e) => {
    e.preventDefault();
    groupBookMutation.mutate({
      farmerGroupId: groupId,
      serviceId,
      requestedWindowStart: new Date(windowStart).toISOString(),
      requestedWindowEnd: new Date(windowEnd).toISOString(),
      notes: groupNotes || null,
      members: groupMembers.map((m) => ({
        farmerId: m.farmerId,
        fieldId: m.fieldId,
        estimatedQuantity: Number(m.estimatedQuantity),
      })),
    });
  };

  if (loadingSvc) return <FarmerPortalShell><LoadingSkeleton rows={6} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader title={t('bookTitle')} subtitle={t('bookSubtitle')} />

        {/* Service Catalog Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((s) => {
            const active = serviceId === s.id;
            const rate = s.resolvedRate;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setServiceId(s.id);
                  setEstimatedQuantity('');
                }}
                className={`rounded-card border-2 p-5 text-left transition-all ${
                  active ? 'border-primary bg-secondary/40' : 'border-border bg-card hover:border-primary/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-10 w-10 items-center justify-center rounded-btn bg-primary/10 text-primary">
                      <Tractor className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-[15px] font-semibold text-ink">{s.name}</h3>
                      <p className="text-[12px] text-muted">{s.billingUnit.replace('PER_', '/')}</p>
                    </div>
                  </div>
                  {active && <CheckCircle2 className="h-5 w-5 text-primary" />}
                </div>
                <div className="mt-4">
                  {rate?.isConfigured ? (
                    <p className="text-[20px] font-bold text-primary">
                      {formatINR(rate.appliedRate)}{' '}
                      <span className="text-[12px] font-normal text-muted">
                        / {s.billingUnit.replace('PER_', '').toLowerCase()}
                      </span>
                    </p>
                  ) : (
                    <p className="text-[13px] font-medium text-warning">{t('rateUnconfigured')}</p>
                  )}
                  {rate?.rateSource === 'GROUP_AGREEMENT' && (
                    <span className="mt-1 inline-block rounded bg-secondary px-2 py-0.5 text-[11px] font-semibold text-ink">
                      {t('groupRateApplied')} ({rate.group?.name})
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-muted">
                  {s.includesOperator && <span>• {t('operatorIncluded')}</span>}
                  {s.includesFuel && <span>• {t('fuelIncluded')}</span>}
                  {s.defaultDepositAmount != null && (
                    <span>• {t('securityDeposit')}: {formatINR(s.defaultDepositAmount)}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Mode Tabs */}
        <div className="flex gap-2 border-b border-border">
          <button
            type="button"
            onClick={() => setTab('individual')}
            className={`border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors ${
              tab === 'individual' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            {t('individualBooking')}
          </button>
          <button
            type="button"
            onClick={() => setTab('group')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors ${
              tab === 'group' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            <Users className="h-4 w-4" />
            {t('groupBooking')}
          </button>
        </div>

        {tab === 'individual' ? (
          <form onSubmit={handleIndividualSubmit} className="rounded-card border border-border bg-card p-6 space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Select
                label={t('selectService')}
                required
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                placeholder={t('selectService')}
                options={services.map((s) => ({ value: s.id, label: s.name }))}
              />
              <Select
                label={t('selectField')}
                required
                value={fieldId}
                onChange={(e) => setFieldId(e.target.value)}
                placeholder={t('selectField')}
                options={fields.map((f) => ({
                  value: f.id,
                  label: `${f.name} — ${f.standardizedAcres} ${t('unit_ACRE')} (${f.villageName})`,
                }))}
              />
              <Input
                label={t('crop')}
                value={cropType}
                onChange={(e) => setCropType(e.target.value)}
              />
              <Input
                label={`${t('quantity')} (${selectedService?.billingUnit?.replace('PER_', '') || ''})`}
                type="number"
                step="0.1"
                min="0.1"
                required
                value={estimatedQuantity}
                onChange={(e) => setEstimatedQuantity(e.target.value)}
              />
              <Input
                label={t('preferredDate')}
                type="datetime-local"
                required
                value={requestedStart}
                onChange={(e) => setRequestedStart(e.target.value)}
              />
            </div>

            <Textarea
              label={t('bookingNotes')}
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />

            {estimate && (
              <div className="rounded-btn border border-primary/30 bg-secondary/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-medium text-muted">{t('estimatedCost')}</p>
                    <p className="text-[24px] font-bold text-primary">
                      {estimate.estimatedAmount != null
                        ? formatINR(estimate.estimatedAmount)
                        : t('rateUnconfigured')}
                    </p>
                  </div>
                  {estimate.securityDeposit != null && (
                    <div className="text-right">
                      <p className="text-[12px] text-muted">{t('securityDeposit')}</p>
                      <p className="text-[16px] font-semibold text-ink">{formatINR(estimate.securityDeposit)}</p>
                    </div>
                  )}
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-[12px] text-ink/80">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  {t('estimateNote')}
                </p>
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" size="lg" loading={bookMutation.isPending}>
                {t('submitBooking')}
              </Button>
            </div>
          </form>
        ) : groups.length === 0 ? (
          <EmptyState title={t('noGroupsTitle')} description={t('noGroupsDesc')} icon={Users} />
        ) : (
          <form onSubmit={handleGroupSubmit} className="rounded-card border border-border bg-card p-6 space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Select
                label={t('selectGroup')}
                required
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                placeholder={t('selectGroup')}
                options={groups.map((g) => ({ value: g.id, label: `${g.name} (${g.members.length})` }))}
              />
              <Select
                label={t('selectService')}
                required
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                placeholder={t('selectService')}
                options={services.map((s) => ({ value: s.id, label: s.name }))}
              />
              <Input
                label={t('windowStart')}
                type="datetime-local"
                required
                value={windowStart}
                onChange={(e) => setWindowStart(e.target.value)}
              />
              <Input
                label={t('windowEnd')}
                type="datetime-local"
                required
                value={windowEnd}
                onChange={(e) => setWindowEnd(e.target.value)}
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[14px] font-semibold text-ink">Members ({groupMembers.length})</p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={Plus}
                  onClick={() =>
                    setGroupMembers((p) => [...p, { farmerId: '', fieldId: '', estimatedQuantity: '2' }])
                  }
                >
                  {t('addMemberRow')}
                </Button>
              </div>
              {groupMembers.map((m, idx) => {
                const memObj = selectedGroup?.members?.find((x) => x.id === m.farmerId);
                return (
                  <div key={idx} className="grid grid-cols-1 gap-3 rounded-btn border border-border bg-app-bg p-3 sm:grid-cols-4 sm:items-end">
                    <Select
                      label={`#${idx + 1}`}
                      required
                      value={m.farmerId}
                      onChange={(e) =>
                        setGroupMembers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, farmerId: e.target.value, fieldId: '' } : row))
                        )
                      }
                      placeholder="Farmer"
                      options={(selectedGroup?.members || []).map((fm) => ({
                        value: fm.id,
                        label: fm.fullName,
                      }))}
                    />
                    <Select
                      label={t('selectField')}
                      required
                      value={m.fieldId}
                      onChange={(e) =>
                        setGroupMembers((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, fieldId: e.target.value } : row))
                        )
                      }
                      placeholder="Field"
                      options={(memObj?.fields || []).map((fl) => ({
                        value: fl.id,
                        label: `${fl.name} (${fl.standardizedAcres} ac)`,
                      }))}
                    />
                    <Input
                      label={t('quantity')}
                      type="number"
                      step="0.1"
                      min="0.1"
                      required
                      value={m.estimatedQuantity}
                      onChange={(e) =>
                        setGroupMembers((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, estimatedQuantity: e.target.value } : row
                          )
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      icon={Trash2}
                      disabled={groupMembers.length === 1}
                      onClick={() => setGroupMembers((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      {t('cancel')}
                    </Button>
                  </div>
                );
              })}
            </div>

            <Textarea
              label={t('bookingNotes')}
              rows={2}
              value={groupNotes}
              onChange={(e) => setGroupNotes(e.target.value)}
            />

            <div className="flex justify-end">
              <Button type="submit" size="lg" loading={groupBookMutation.isPending}>
                {t('submitGroupBooking')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </FarmerPortalShell>
  );
}
