import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Sprout, CalendarRange } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  DataTable,
  StatusBadge,
  Modal,
  Input,
  Select,
  Textarea,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage } from '../../utils/format.js';

const EMPTY_SEASON = { code: '', name: '', startMonthDay: '06-01', endMonthDay: '10-31', description: '', isActive: true };
const EMPTY_CROP = { code: '', name: '', seasonId: '', notes: '', isActive: true };

export default function CropsSeasonsPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['admin:settings:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [seasonModal, setSeasonModal] = useState(false);
  const [editingSeason, setEditingSeason] = useState(null);
  const [seasonForm, setSeasonForm] = useState(EMPTY_SEASON);

  const [cropModal, setCropModal] = useState(false);
  const [editingCrop, setEditingCrop] = useState(null);
  const [cropForm, setCropForm] = useState(EMPTY_CROP);

  const seasonsQuery = useQuery({
    queryKey: ['master-seasons'],
    queryFn: () => unwrap(api.get('/admin/master-data/seasons')),
  });
  const cropsQuery = useQuery({
    queryKey: ['master-crops'],
    queryFn: () => unwrap(api.get('/admin/master-data/crops')),
  });

  const saveSeasonMut = useMutation({
    mutationFn: ({ id, payload }) =>
      id
        ? unwrap(api.patch(`/admin/master-data/seasons/${id}`, payload))
        : unwrap(api.post('/admin/master-data/seasons', payload)),
    onSuccess: () => {
      toast.success(editingSeason ? 'Season updated' : 'Season created');
      setSeasonModal(false);
      setEditingSeason(null);
      setSeasonForm(EMPTY_SEASON);
      qc.invalidateQueries({ queryKey: ['master-seasons'] });
      qc.invalidateQueries({ queryKey: ['master-crops'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const saveCropMut = useMutation({
    mutationFn: ({ id, payload }) =>
      id
        ? unwrap(api.patch(`/admin/master-data/crops/${id}`, payload))
        : unwrap(api.post('/admin/master-data/crops', payload)),
    onSuccess: () => {
      toast.success(editingCrop ? 'Crop updated' : 'Crop created');
      setCropModal(false);
      setEditingCrop(null);
      setCropForm(EMPTY_CROP);
      qc.invalidateQueries({ queryKey: ['master-crops'] });
      qc.invalidateQueries({ queryKey: ['master-seasons'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const seasons = seasonsQuery.data?.items || [];
  const crops = cropsQuery.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Crops & Farming Seasons"
        subtitle="Configure Kharif (Soybean), Rabi (Wheat), and Zaid seasons along with associated crops"
        actions={
          canWrite && (
            <>
              <Button variant="outline" icon={Plus} onClick={() => { setEditingSeason(null); setSeasonForm(EMPTY_SEASON); setSeasonModal(true); }}>
                Add Season
              </Button>
              <Button icon={Plus} onClick={() => { setEditingCrop(null); setCropForm({ ...EMPTY_CROP, seasonId: seasons[0]?.id || '' }); setCropModal(true); }}>
                Add Crop
              </Button>
            </>
          )
        }
      />

      <div className="space-y-6">
        <section>
          <div className="mb-2 flex items-center gap-2">
            <CalendarRange className="h-4 w-4 text-primary" />
            <h2 className="text-[16px] font-semibold text-ink">Farming Seasons</h2>
          </div>
          {seasonsQuery.isError ? (
            <ErrorState message={extractErrorMessage(seasonsQuery.error)} onRetry={() => seasonsQuery.refetch()} />
          ) : (
            <DataTable
              loading={seasonsQuery.isLoading}
              data={seasons}
              emptyTitle="No seasons configured"
              columns={[
                { key: 'code', label: 'Code' },
                { key: 'name', label: 'Season Name' },
                { key: 'startMonthDay', label: 'Start (MM-DD)' },
                { key: 'endMonthDay', label: 'End (MM-DD)' },
                { key: 'crops', label: 'Crops Count', align: 'right', render: (r) => r._count?.crops ?? r.crops?.length ?? 0 },
                { key: 'description', label: 'Notes', render: (r) => r.description || '—' },
                { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
                ...(canWrite
                  ? [
                      {
                        key: 'actions',
                        label: '',
                        align: 'right',
                        render: (r) => (
                          <Button
                            variant="outline"
                            size="sm"
                            icon={Pencil}
                            onClick={() => {
                              setEditingSeason(r);
                              setSeasonForm({
                                code: r.code,
                                name: r.name,
                                startMonthDay: r.startMonthDay,
                                endMonthDay: r.endMonthDay,
                                description: r.description || '',
                                isActive: Boolean(r.isActive),
                              });
                              setSeasonModal(true);
                            }}
                          >
                            Edit
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </section>

        <section>
          <div className="mb-2 flex items-center gap-2">
            <Sprout className="h-4 w-4 text-primary" />
            <h2 className="text-[16px] font-semibold text-ink">Crops</h2>
          </div>
          {cropsQuery.isError ? (
            <ErrorState message={extractErrorMessage(cropsQuery.error)} onRetry={() => cropsQuery.refetch()} />
          ) : (
            <DataTable
              loading={cropsQuery.isLoading}
              data={crops}
              emptyTitle="No crops configured"
              columns={[
                { key: 'code', label: 'Code' },
                { key: 'name', label: 'Crop Name' },
                { key: 'season', label: 'Associated Season', render: (r) => r.season?.name || '—' },
                { key: 'notes', label: 'Notes', render: (r) => r.notes || '—' },
                { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
                ...(canWrite
                  ? [
                      {
                        key: 'actions',
                        label: '',
                        align: 'right',
                        render: (r) => (
                          <Button
                            variant="outline"
                            size="sm"
                            icon={Pencil}
                            onClick={() => {
                              setEditingCrop(r);
                              setCropForm({
                                code: r.code,
                                name: r.name,
                                seasonId: r.seasonId,
                                notes: r.notes || '',
                                isActive: Boolean(r.isActive),
                              });
                              setCropModal(true);
                            }}
                          >
                            Edit
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </section>
      </div>

      {/* Season Modal */}
      <Modal
        open={seasonModal}
        onClose={() => { setSeasonModal(false); setEditingSeason(null); setSeasonForm(EMPTY_SEASON); }}
        title={editingSeason ? `Edit Season — ${editingSeason.name}` : 'Add Farming Season'}
        footer={
          <>
            <Button variant="outline" onClick={() => { setSeasonModal(false); setEditingSeason(null); setSeasonForm(EMPTY_SEASON); }}>Cancel</Button>
            <Button
              loading={saveSeasonMut.isPending}
              onClick={() =>
                saveSeasonMut.mutate({
                  id: editingSeason?.id || null,
                  payload: { ...seasonForm, code: seasonForm.code.trim().toUpperCase(), name: seasonForm.name.trim(), description: seasonForm.description.trim() || null },
                })
              }
            >
              {editingSeason ? 'Save Changes' : 'Create Season'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Season Code" required value={seasonForm.code} onChange={(e) => setSeasonForm({ ...seasonForm, code: e.target.value })} placeholder="KHARIF" />
            <Input label="Season Name" required value={seasonForm.name} onChange={(e) => setSeasonForm({ ...seasonForm, name: e.target.value })} placeholder="Kharif (Soybean)" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Start (MM-DD)" required value={seasonForm.startMonthDay} onChange={(e) => setSeasonForm({ ...seasonForm, startMonthDay: e.target.value })} placeholder="06-01" />
            <Input label="End (MM-DD)" required value={seasonForm.endMonthDay} onChange={(e) => setSeasonForm({ ...seasonForm, endMonthDay: e.target.value })} placeholder="10-31" />
          </div>
          <Textarea label="Description" rows={2} value={seasonForm.description} onChange={(e) => setSeasonForm({ ...seasonForm, description: e.target.value })} />
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" className="accent-[#287A50]" checked={seasonForm.isActive} onChange={(e) => setSeasonForm({ ...seasonForm, isActive: e.target.checked })} />
            Active season
          </label>
        </div>
      </Modal>

      {/* Crop Modal */}
      <Modal
        open={cropModal}
        onClose={() => { setCropModal(false); setEditingCrop(null); setCropForm(EMPTY_CROP); }}
        title={editingCrop ? `Edit Crop — ${editingCrop.name}` : 'Add Crop'}
        footer={
          <>
            <Button variant="outline" onClick={() => { setCropModal(false); setEditingCrop(null); setCropForm(EMPTY_CROP); }}>Cancel</Button>
            <Button
              loading={saveCropMut.isPending}
              onClick={() => {
                if (!cropForm.seasonId) {
                  toast.error('Please select a farming season');
                  return;
                }
                saveCropMut.mutate({
                  id: editingCrop?.id || null,
                  payload: { ...cropForm, code: cropForm.code.trim().toUpperCase(), name: cropForm.name.trim(), notes: cropForm.notes.trim() || null },
                });
              }}
            >
              {editingCrop ? 'Save Changes' : 'Create Crop'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Crop Code" required value={cropForm.code} onChange={(e) => setCropForm({ ...cropForm, code: e.target.value })} placeholder="SOYBEAN" />
            <Input label="Crop Name" required value={cropForm.name} onChange={(e) => setCropForm({ ...cropForm, name: e.target.value })} placeholder="Soybean" />
          </div>
          <Select
            label="Associated Season"
            required
            value={cropForm.seasonId}
            onChange={(e) => setCropForm({ ...cropForm, seasonId: e.target.value })}
            options={seasons.map((s) => ({ value: s.id, label: `${s.name} (${s.startMonthDay} → ${s.endMonthDay})` }))}
          />
          <Textarea label="Notes" rows={2} value={cropForm.notes} onChange={(e) => setCropForm({ ...cropForm, notes: e.target.value })} />
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" className="accent-[#287A50]" checked={cropForm.isActive} onChange={(e) => setCropForm({ ...cropForm, isActive: e.target.checked })} />
            Active crop
          </label>
        </div>
      </Modal>
    </div>
  );
}
