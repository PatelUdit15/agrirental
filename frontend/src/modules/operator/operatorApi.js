import { api, unwrap } from '../../services/api.js';

export const operatorApi = {
  getDashboard: () => unwrap(api.get('/operator/dashboard')),
  listJobs: (params) => unwrap(api.get('/operator/jobs', { params })),
  getJob: (id) => unwrap(api.get(`/operator/jobs/${id}`)),
  getCompletionContract: (id) => unwrap(api.get(`/operator/jobs/${id}/completion-contract`)),
  submitInspection: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/inspection`, payload)),
  transitionJob: (id, payload, idempotencyKey) =>
    unwrap(
      api.post(`/operator/jobs/${id}/transition`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
    ),
  pauseJob: (id, payload, idempotencyKey) =>
    unwrap(
      api.post(`/operator/jobs/${id}/pause`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
    ),
  resumeFromPause: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/resume-pause`, payload)),
  recordMeter: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/meters`, payload)),
  requestMeterCorrection: (id, readingId, payload) =>
    unwrap(api.post(`/operator/jobs/${id}/meters/${readingId}/correction-request`, payload)),
  reviewMeterCorrection: (id, readingId, payload) =>
    unwrap(api.post(`/operator/jobs/${id}/meters/${readingId}/correction-review`, payload)),
  recordArea: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/area`, payload)),
  recordDowntime: (id, payload, idempotencyKey) =>
    unwrap(
      api.post(`/operator/jobs/${id}/downtimes`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
    ),
  approveDowntime: (id, downtimeId, payload) =>
    unwrap(api.post(`/operator/jobs/${id}/downtimes/${downtimeId}/approve`, payload)),
  approveWorkHours: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/work-hours/approve`, payload)),
  uploadPhoto: (id, file, { category = 'FIELD_COMPLETION', caption = '', equipmentId = '', onProgress } = {}) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('category', category);
    if (caption) formData.append('caption', caption);
    if (equipmentId) formData.append('equipmentId', equipmentId);
    return unwrap(
      api.post(`/operator/jobs/${id}/photos/upload`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (onProgress && evt.total) {
            onProgress(Math.round((evt.loaded * 100) / evt.total));
          }
        },
      })
    );
  },
  requestVerificationOtp: (id, payload = {}) =>
    unwrap(api.post(`/operator/jobs/${id}/verification/otp/request`, payload)),
  submitVerification: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/verification`, payload)),
  resolveDispute: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/dispute/resolve`, payload)),
  submitFuel: (id, payload, idempotencyKey) =>
    unwrap(
      api.post(`/operator/jobs/${id}/fuel`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
    ),
  reportBreakdown: (id, payload, idempotencyKey) =>
    unwrap(
      api.post(`/operator/jobs/${id}/breakdown`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
    ),
  resumeSegment: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/resume`, payload)),
  completeJob: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/complete`, payload)),
  getHistory: (params) => unwrap(api.get('/operator/history', { params })),
  getWorkHours: (params) => unwrap(api.get('/operator/work-hours', { params })),
  getNotifications: () => unwrap(api.get('/operator/notifications')),
  getProfile: () => unwrap(api.get('/operator/profile')),
  getMediaStatus: () => unwrap(api.get('/operator/media/status')),
};
