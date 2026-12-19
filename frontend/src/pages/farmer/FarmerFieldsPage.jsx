import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus, Pencil, Ruler, Calculator } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  Input,
  Select,
  Textarea,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

const EMPTY_FORM = {
  name: '',
  villageId: '',
  originalArea: '',
  originalUnit: 'BIGHA',
  cropType: '',
  latitude: '',
  longitude: '',
  accessInstructions: '',
};

export default function FarmerFieldsPage() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingField, setEditingField] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [conversionPreview, setConversionPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['farmer-fields'],
    queryFn: async () => (await api.get('/farmer/fields')).data?.data,
  });

  const { data: villagesData } = useQuery({
    queryKey: ['farmer-ref-villages'],
    queryFn: async () => (await api.get('/farmer/reference/villages')).data?.data?.items || [],
  });

  const { data: cropsData } = useQuery({
    queryKey: ['farmer-ref-crops'],
    queryFn: async () => (await api.get('/farmer/reference/crops')).data?.data?.items || [],
  });

  const saveMutation = useMutation({
    mutationFn: async (payload) => {
      if (editingField) {
        return (await api.patch(`/farmer/fields/${editingField.id}`, payload)).data?.data;
      }
      return (await api.post('/farmer/fields', payload)).data?.data;
    },
    onSuccess: () => {
      toast.success(t('fieldSaved'));
      queryClient.invalidateQueries({ queryKey: ['farmer-fields'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
      setModalOpen(false);
      setEditingField(null);
      setForm(EMPTY_FORM);
      setConversionPreview(null);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openCreate = () => {
    setEditingField(null);
    setForm({
      ...EMPTY_FORM,
      villageId: data?.farmer?.villageId || '',
    });
    setConversionPreview(null);
    setPreviewError('');
    setModalOpen(true);
  };

  const openEdit = (field) => {
    setEditingField(field);
    setForm({
      name: field.name || '',
      villageId: field.villageId || '',
      originalArea: String(field.originalArea ?? ''),
      originalUnit: field.originalUnit || 'BIGHA',
      cropType: field.cropType || '',
      latitude: field.latitude != null ? String(field.latitude) : '',
      longitude: field.longitude != null ? String(field.longitude) : '',
      accessInstructions: field.accessInstructions || '',
    });
    setConversionPreview({
      standardizedAcres: field.standardizedAcres,
      conversionFactor: field.conversionFactor,
      village: { district: field.district },
    });
    setPreviewError('');
    setModalOpen(true);
  };

  const handlePreviewConversion = async () => {
    setPreviewError('');
    setConversionPreview(null);
    if (!form.villageId || !form.originalArea || Number(form.originalArea) <= 0) return;
    try {
      const res = await api.post('/farmer/fields/convert-preview', {
        villageId: form.villageId,
        originalArea: Number(form.originalArea),
        originalUnit: form.originalUnit,
      });
      setConversionPreview(res.data?.data);
    } catch (err) {
      setPreviewError(extractErrorMessage(err));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    saveMutation.mutate({
      name: form.name.trim(),
      villageId: form.villageId,
      originalArea: Number(form.originalArea),
      originalUnit: form.originalUnit,
      cropType: form.cropType || null,
      latitude: form.latitude !== '' ? Number(form.latitude) : null,
      longitude: form.longitude !== '' ? Number(form.longitude) : null,
      accessInstructions: form.accessInstructions || null,
    });
  };

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={4} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const fields = data?.items || [];
  const villages = villagesData || [];
  const crops = cropsData || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader
          title={t('fieldsTitle')}
          subtitle={t('fieldsSubtitle')}
          actions={<Button icon={Plus} onClick={openCreate}>{t('addField')}</Button>}
        />

        {fields.length === 0 ? (
          <EmptyState
            title={t('noFieldsTitle')}
            description={t('noFieldsDesc')}
            icon={MapPin}
            action={<Button icon={Plus} onClick={openCreate}>{t('addField')}</Button>}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {fields.map((fl) => (
              <div
                key={fl.id}
                className="flex flex-col justify-between rounded-card border border-border bg-card p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[16px] font-semibold text-ink">{fl.name}</h3>
                      <p className="text-[12px] text-muted">
                        {fl.villageName}, {fl.district} · {fl.code}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" icon={Pencil} onClick={() => openEdit(fl)}>
                      {t('edit')}
                    </Button>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 rounded-btn bg-app-bg p-3 text-[13px]">
                    <div>
                      <p className="text-[11px] text-muted">{t('originalArea')}</p>
                      <p className="font-semibold text-ink">
                        {fl.originalArea} {t(`unit_${fl.originalUnit}`)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('convertedAcres')}</p>
                      <p className="font-semibold text-primary">
                        {fl.standardizedAcres} {t('unit_ACRE')}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('conversionFactor')}</p>
                      <p className="font-medium text-ink">{fl.conversionFactor}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('crop')}</p>
                      <p className="font-medium text-ink">{fl.cropType || '—'}</p>
                    </div>
                  </div>

                  {fl.accessInstructions && (
                    <p className="mt-3 text-[12px] text-muted">{fl.accessInstructions}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editingField ? t('editField') : t('addField')}
          size="md"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label={t('fieldName')}
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />

            <Select
              label={t('village')}
              required
              value={form.villageId}
              onChange={(e) => setForm({ ...form, villageId: e.target.value })}
              placeholder={t('village')}
              options={villages.map((v) => ({
                value: v.id,
                label: `${v.name} (${v.district}, ${v.state})`,
              }))}
            />

            <div className="grid grid-cols-2 gap-3">
              <Input
                label={t('originalArea')}
                type="number"
                step="0.01"
                min="0.01"
                required
                value={form.originalArea}
                onChange={(e) => setForm({ ...form, originalArea: e.target.value })}
              />
              <Select
                label={t('unit')}
                value={form.originalUnit}
                onChange={(e) => setForm({ ...form, originalUnit: e.target.value })}
                options={[
                  { value: 'BIGHA', label: t('unit_BIGHA') },
                  { value: 'ACRE', label: t('unit_ACRE') },
                  { value: 'HECTARE', label: t('unit_HECTARE') },
                  { value: 'SQUARE_METER', label: t('unit_SQUARE_METER') },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" size="sm" icon={Calculator} onClick={handlePreviewConversion}>
                {t('previewConversion')}
              </Button>
              {conversionPreview && (
                <span className="inline-flex items-center gap-1.5 rounded-btn bg-secondary/60 px-3 py-1.5 text-[13px] font-medium text-ink">
                  <Ruler className="h-4 w-4 text-primary" />
                  = <strong>{conversionPreview.standardizedAcres}</strong> {t('unit_ACRE')} (×{conversionPreview.conversionFactor})
                </span>
              )}
              {previewError && <span className="text-[12px] text-danger">{previewError}</span>}
            </div>

            {crops.length > 0 ? (
              <Select
                label={t('crop')}
                value={form.cropType}
                onChange={(e) => setForm({ ...form, cropType: e.target.value })}
                placeholder="—"
                options={crops.map((c) => ({ value: c.name, label: c.name }))}
              />
            ) : (
              <Input
                label={t('crop')}
                value={form.cropType}
                onChange={(e) => setForm({ ...form, cropType: e.target.value })}
              />
            )}

            <div className="grid grid-cols-2 gap-3">
              <Input
                label={t('latitude')}
                type="number"
                step="any"
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: e.target.value })}
              />
              <Input
                label={t('longitude')}
                type="number"
                step="any"
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: e.target.value })}
              />
            </div>

            <Textarea
              label={t('locationNotes')}
              rows={2}
              value={form.accessInstructions}
              onChange={(e) => setForm({ ...form, accessInstructions: e.target.value })}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setModalOpen(false)}>
                {t('cancel')}
              </Button>
              <Button type="submit" loading={saveMutation.isPending}>
                {t('save')}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </FarmerPortalShell>
  );
}
