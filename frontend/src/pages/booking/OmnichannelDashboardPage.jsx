import React, { useEffect, useState } from 'react';
import {
  PhoneCall,
  PhoneMissed,
  MessageSquare,
  Mic,
  UserCheck,
  MapPin,
  RefreshCw,
  Send,
} from 'lucide-react';
import { api } from '../../services/api';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
  DataTable,
} from '../../components/shared';

export default function OmnichannelDashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Voice & Webhook Simulator state
  const [simChannel, setSimChannel] = useState('whatsapp');
  const [simPhone, setSimPhone] = useState('9876543210');
  const [simName, setSimName] = useState('Ramesh Patel');
  const [simText, setSimText] = useState('Mujhe kal 12 bigha khet ke liye rotavator chahiye');
  const [simResult, setSimResult] = useState(null);
  const [simLoading, setSimLoading] = useState(false);

  // Farmer Lookup & Field Registration state
  const [lookupPhone, setLookupPhone] = useState('');
  const [farmerLookup, setFarmerLookup] = useState(null);
  const [fieldForm, setFieldForm] = useState({
    farmerId: '',
    villageId: '',
    name: '',
    district: 'Indore',
    unit: 'BIGHA',
    originalArea: '',
    cropType: 'Wheat',
  });
  const [fieldMsg, setFieldMsg] = useState('');

  const fetchDashboard = async () => {
    try {
      setLoading(true);
      setError('');
      const res = await api.get('/omnichannel/dashboard');
      setData(res.data?.data || res.data);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load omnichannel dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  const handleSimulateWebhook = async (e) => {
    e.preventDefault();
    try {
      setSimLoading(true);
      setSimResult(null);
      const endpoint =
        simChannel === 'call'
          ? '/omnichannel/webhooks/call'
          : simChannel === 'missed-call'
          ? '/omnichannel/webhooks/missed-call'
          : '/omnichannel/webhooks/whatsapp';

      const res = await api.post(endpoint, {
        provider: 'SANDBOX_UI',
        externalEventId: `ui-${simChannel}-${Date.now()}`,
        phone: simPhone,
        callerName: simName,
        transcript: simText,
        message: simText,
        isSimulated: true,
      });
      setSimResult(res.data?.data || res.data);
      fetchDashboard();
    } catch (err) {
      setSimResult({ error: err?.response?.data?.message || 'Simulation failed' });
    } finally {
      setSimLoading(false);
    }
  };

  const handleCallbackUpdate = async (id, status) => {
    try {
      await api.patch(`/omnichannel/callbacks/${id}`, { status });
      fetchDashboard();
    } catch (err) {
      alert(err?.response?.data?.message || 'Failed to update callback');
    }
  };

  const handleFarmerLookup = async (e) => {
    e.preventDefault();
    if (!lookupPhone.trim()) return;
    try {
      const res = await api.get(`/omnichannel/farmers/lookup?phone=${encodeURIComponent(lookupPhone)}`);
      const payload = res.data?.data || res.data;
      setFarmerLookup(payload);
      if (payload?.farmers?.[0]) {
        setFieldForm((prev) => ({
          ...prev,
          farmerId: payload.farmers[0].id,
          villageId: payload.farmers[0].villageId || prev.villageId,
        }));
      }
    } catch (err) {
      alert(err?.response?.data?.message || 'Lookup failed');
    }
  };

  const handleRegisterField = async (e) => {
    e.preventDefault();
    setFieldMsg('');
    try {
      const res = await api.post('/omnichannel/fields/register', {
        ...fieldForm,
        originalArea: Number(fieldForm.originalArea),
      });
      const created = res.data?.data || res.data;
      setFieldMsg(
        `Field saved (${created.areaInAcres} acres, status: ${created.verificationStatus || 'VERIFIED'})`
      );
      if (lookupPhone) handleFarmerLookup({ preventDefault: () => {} });
    } catch (err) {
      setFieldMsg(err?.response?.data?.message || 'Failed to register field');
    }
  };

  if (loading && !data) return <LoadingSkeleton rows={6} />;
  if (error) return <ErrorState message={error} onRetry={fetchDashboard} />;

  const kpis = data?.kpis || {};
  const inboxItems = data?.inboxItems || [];
  const callbacks = data?.callbacks || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Omnichannel Booking Inbox"
        subtitle="Unified intake for calls, missed calls, WhatsApp text & Hindi voice notes"
        actions={
          <Button variant="secondary" onClick={fetchDashboard}>
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard title="Incoming Requests" value={kpis.totalRequests ?? 0} icon={MessageSquare} />
        <StatCard title="Pending Callbacks" value={kpis.pendingCallbacks ?? 0} icon={PhoneMissed} />
        <StatCard title="Voice Notes" value={kpis.unprocessedVoiceNotes ?? 0} icon={Mic} />
        <StatCard title="Manual Review" value={kpis.manualReviewCount ?? 0} icon={UserCheck} />
        <StatCard title="Waitlisted" value={kpis.waitlistedBookings ?? 0} icon={PhoneCall} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Sandbox Webhook & Voice-to-Booking Simulator */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-gray-900">
              Omnichannel & Voice-to-Booking Simulator (Sandbox)
            </h2>
            <StatusBadge status="SIMULATED" />
          </div>
          <form onSubmit={handleSimulateWebhook} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select
                label="Channel"
                value={simChannel}
                onChange={(e) => setSimChannel(e.target.value)}
                options={[
                  { value: 'whatsapp', label: 'WhatsApp / Voice' },
                  { value: 'call', label: 'Incoming Call' },
                  { value: 'missed-call', label: 'Missed Call' },
                ]}
              />
              <Input
                label="Farmer Phone"
                value={simPhone}
                onChange={(e) => setSimPhone(e.target.value)}
                required
              />
              <Input
                label="Caller Name"
                value={simName}
                onChange={(e) => setSimName(e.target.value)}
              />
            </div>
            {simChannel !== 'missed-call' && (
              <Textarea
                label="Hindi / Hinglish Transcript or Message"
                rows={2}
                value={simText}
                onChange={(e) => setSimText(e.target.value)}
              />
            )}
            <Button type="submit" disabled={simLoading}>
              <Send className="w-4 h-4 mr-2" />
              {simLoading ? 'Processing...' : 'Simulate Incoming Event'}
            </Button>
          </form>
          {simResult && (
            <pre className="text-xs bg-gray-50 border border-gray-200 rounded-lg p-3 overflow-x-auto">
              {JSON.stringify(simResult, null, 2)}
            </pre>
          )}
        </div>

        {/* Smart Farmer Lookup & District Area Normalization */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">
            Smart Farmer Lookup & District Field Registration
          </h2>
          <form onSubmit={handleFarmerLookup} className="flex gap-2 items-end">
            <div className="flex-1">
              <Input
                label="Normalized Mobile Number"
                placeholder="e.g. 9876543210"
                value={lookupPhone}
                onChange={(e) => setLookupPhone(e.target.value)}
              />
            </div>
            <Button type="submit">Lookup</Button>
          </form>

          {farmerLookup && (
            <div className="text-sm bg-gray-50 rounded-lg p-3 border border-gray-200 space-y-1">
              <p className="font-medium text-gray-800">
                Found {farmerLookup.farmers?.length || 0} farmer profile(s)
              </p>
              {farmerLookup.farmers?.map((f) => (
                <div key={f.id} className="text-xs text-gray-600">
                  • {f.name} ({f.phone}) — Fields: {f.fields?.length || 0}
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleRegisterField} className="grid grid-cols-2 gap-3 pt-2 border-t">
            <Input
              label="Farmer ID"
              value={fieldForm.farmerId}
              onChange={(e) => setFieldForm({ ...fieldForm, farmerId: e.target.value })}
              required
            />
            <Input
              label="Field Name"
              placeholder="e.g. North Plot"
              value={fieldForm.name}
              onChange={(e) => setFieldForm({ ...fieldForm, name: e.target.value })}
              required
            />
            <Input
              label="District"
              value={fieldForm.district}
              onChange={(e) => setFieldForm({ ...fieldForm, district: e.target.value })}
              required
            />
            <Select
              label="Unit"
              value={fieldForm.unit}
              onChange={(e) => setFieldForm({ ...fieldForm, unit: e.target.value })}
              options={[
                { value: 'BIGHA', label: 'Bigha' },
                { value: 'ACRE', label: 'Acre' },
                { value: 'HECTARE', label: 'Hectare' },
              ]}
            />
            <Input
              label="Original Area"
              type="number"
              step="0.01"
              value={fieldForm.originalArea}
              onChange={(e) => setFieldForm({ ...fieldForm, originalArea: e.target.value })}
              required
            />
            <Input
              label="Crop Type"
              value={fieldForm.cropType}
              onChange={(e) => setFieldForm({ ...fieldForm, cropType: e.target.value })}
            />
            <div className="col-span-2 flex items-center justify-between">
              <Button type="submit" variant="secondary">
                <MapPin className="w-4 h-4 mr-2" />
                Register & Normalize Field
              </Button>
              {fieldMsg && <span className="text-xs text-emerald-700 font-medium">{fieldMsg}</span>}
            </div>
          </form>
        </div>
      </div>

      {/* Missed Call Callbacks */}
      <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <h2 className="text-base font-semibold text-gray-900">Missed-Call Callback Tasks</h2>
        {callbacks.length === 0 ? (
          <EmptyState title="No callback tasks" description="Missed calls will appear here automatically." />
        ) : (
          <DataTable
            columns={[
              { key: 'taskCode', label: 'Task Code' },
              { key: 'callerPhone', label: 'Phone' },
              { key: 'callerName', label: 'Caller' },
              {
                key: 'status',
                label: 'Status',
                render: (row) => <StatusBadge status={row.status} />,
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (row) => (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleCallbackUpdate(row.id, 'COMPLETED')}
                    >
                      Mark Done
                    </Button>
                  </div>
                ),
              },
            ]}
            data={callbacks}
          />
        )}
      </div>

      {/* Omnichannel Request Inbox */}
      <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <h2 className="text-base font-semibold text-gray-900">Recent Communication Events</h2>
        {inboxItems.length === 0 ? (
          <EmptyState title="Inbox is empty" description="Incoming calls and WhatsApp messages appear here." />
        ) : (
          <DataTable
            columns={[
              { key: 'channel', label: 'Channel' },
              { key: 'senderPhone', label: 'Phone' },
              { key: 'provider', label: 'Provider' },
              {
                key: 'status',
                label: 'Status',
                render: (row) => <StatusBadge status={row.status} />,
              },
              {
                key: 'isSimulated',
                label: 'Mode',
                render: (row) => (row.isSimulated ? <StatusBadge status="SIMULATED" /> : 'LIVE'),
              },
            ]}
            data={inboxItems}
          />
        )}
      </div>
    </div>
  );
}
