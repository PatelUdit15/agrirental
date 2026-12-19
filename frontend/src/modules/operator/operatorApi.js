import { api, unwrap } from '../../services/api.js';

export const operatorApi = {
  getDashboard: () => unwrap(api.get('/operator/dashboard')),
  listJobs: (params) => unwrap(api.get('/operator/jobs', { params })),
  getJob: (id) => unwrap(api.get(`/operator/jobs/${id}`)),
  getCompletionContract: (id) => unwrap(api.get(`/operator/jobs/${id}/completion-contract`)),
  transitionJob: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/transition`, payload)),
  recordMeter: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/meters`, payload)),
  requestMeterCorrection: (id, readingId, payload) =>
    unwrap(api.post(`/operator/jobs/${id}/meters/${readingId}/correction-request`, payload)),
  reviewMeterCorrection: (id, readingId, payload) =>
    unwrap(api.post(`/operator/jobs/${id}/meters/${readingId}/correction-review`, payload)),
  recordArea: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/area`, payload)),
  recordDowntime: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/downtimes`, payload)),
  approveDowntime: (id, downtimeId, payload) =>
    unwrap(api.post(`/operator/jobs/${id}/downtimes/${downtimeId}/approve`, payload)),
  uploadPhoto: (id, file, { category = 'FIELD_COMPLETION', caption = '', onProgress } = {}) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('category', category);
    if (caption) formData.append('caption', caption);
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
  submitVerification: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/verification`, payload)),
  resolveDispute: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/dispute/resolve`, payload)),
  submitFuel: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/fuel`, payload)),
  reportBreakdown: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/breakdown`, payload)),
  resumeSegment: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/resume`, payload)),
  completeJob: (id, payload) => unwrap(api.post(`/operator/jobs/${id}/complete`, payload)),
  getHistory: () => unwrap(api.get('/operator/history')),
  getProfile: () => unwrap(api.get('/operator/profile')),
};
