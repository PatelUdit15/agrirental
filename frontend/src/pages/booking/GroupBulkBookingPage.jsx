import React, { useState } from 'react';
import { Users, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import { api } from '../../services/api';
import { PageHeader, Button, Input } from '../../components/shared';

export default function GroupBulkBookingPage() {
  const [farmerGroupId, setFarmerGroupId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [groupLeaderName, setGroupLeaderName] = useState('');
  const [agreedRate, setAgreedRate] = useState('800');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [notes, setNotes] = useState('');
  const [members, setMembers] = useState([
    { farmerId: '', fieldId: '', estimatedAcres: '3', cropType: 'Wheat' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const addMember = () => {
    setMembers((prev) => [
      ...prev,
      { farmerId: '', fieldId: '', estimatedAcres: '3', cropType: 'Wheat' },
    ]);
  };

  const addTwentySampleRows = () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      farmerId: members[0]?.farmerId || '',
      fieldId: members[0]?.fieldId || '',
      estimatedAcres: '3',
      cropType: i % 2 === 0 ? 'Wheat' : 'Soybean',
    }));
    setMembers(rows);
  };

  const removeMember = (idx) => {
    setMembers((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateMember = (idx, key, val) => {
    setMembers((prev) => prev.map((m, i) => (i === idx ? { ...m, [key]: val } : m)));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      setError('');
      setResult(null);
      const res = await api.post('/omnichannel/group-bookings/bulk', {
        farmerGroupId,
        serviceId,
        groupLeaderName,
        agreedRate: agreedRate ? Number(agreedRate) : undefined,
        windowStart,
        windowEnd,
        notes,
        members: members.map((m) => ({
          ...m,
          estimatedAcres: Number(m.estimatedAcres || 0),
        })),
      });
      setResult(res.data?.data || res.data);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to create bulk group booking');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sarpanch & Group Bulk Booking"
        subtitle="Create parent-child bulk bookings for 20+ village families with negotiated group rates"
        actions={
          <Button variant="secondary" onClick={addTwentySampleRows}>
            <Users className="w-4 h-4 mr-2" />
            Prepare 20-Family Template
          </Button>
        }
      />

      <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-gray-200 p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Input
            label="Farmer Group ID"
            value={farmerGroupId}
            onChange={(e) => setFarmerGroupId(e.target.value)}
            required
          />
          <Input
            label="Rental Service ID"
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
            required
          />
          <Input
            label="Sarpanch / Group Leader Name"
            value={groupLeaderName}
            onChange={(e) => setGroupLeaderName(e.target.value)}
            required
          />
          <Input
            label="Negotiated Group Rate (INR)"
            type="number"
            value={agreedRate}
            onChange={(e) => setAgreedRate(e.target.value)}
          />
          <Input
            label="Window Start"
            type="datetime-local"
            value={windowStart}
            onChange={(e) => setWindowStart(e.target.value)}
            required
          />
          <Input
            label="Window End"
            type="datetime-local"
            value={windowEnd}
            onChange={(e) => setWindowEnd(e.target.value)}
            required
          />
        </div>

        <Input
          label="Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional village cluster notes"
        />

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-800">
              Family Bookings ({members.length})
            </h3>
            <Button type="button" variant="secondary" size="sm" onClick={addMember}>
              <Plus className="w-4 h-4 mr-1" />
              Add Family
            </Button>
          </div>

          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {members.map((m, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end bg-gray-50 p-3 rounded-lg border"
              >
                <Input
                  label={`#${idx + 1} Farmer ID`}
                  value={m.farmerId}
                  onChange={(e) => updateMember(idx, 'farmerId', e.target.value)}
                  required
                />
                <Input
                  label="Field ID"
                  value={m.fieldId}
                  onChange={(e) => updateMember(idx, 'fieldId', e.target.value)}
                />
                <Input
                  label="Est. Acres"
                  type="number"
                  step="0.1"
                  value={m.estimatedAcres}
                  onChange={(e) => updateMember(idx, 'estimatedAcres', e.target.value)}
                />
                <Input
                  label="Crop"
                  value={m.cropType}
                  onChange={(e) => updateMember(idx, 'cropType', e.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => removeMember(idx)}
                  disabled={members.length === 1}
                >
                  <Trash2 className="w-4 h-4 text-red-600" />
                </Button>
              </div>
            ))}
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {result && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            <span>
              Created Group Booking <strong>{result.groupBooking?.groupCode || result.groupBooking?.id}</strong>{' '}
              with {result.childBookings?.length || 0} individual bookings.
            </span>
          </div>
        )}

        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating Bulk Bookings...' : 'Create Group Bulk Booking'}
        </Button>
      </form>
    </div>
  );
}
