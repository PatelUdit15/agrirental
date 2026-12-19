import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './payments.service.js';

export const recordPayment = asyncHandler(async (req, res) => {
  const payment = await svc.recordPayment({ data: req.body, req });
  return sendSuccess(res, payment, 'Payment recorded successfully', 201);
});

export const confirmPayment = asyncHandler(async (req, res) => {
  const payment = await svc.confirmPayment({
    id: req.params.id,
    data: req.body,
    req,
  });
  return sendSuccess(res, payment, 'Pending payment confirmed successfully');
});

export const allocatePayment = asyncHandler(async (req, res) => {
  const payment = await svc.allocateExistingPayment({
    id: req.params.id,
    allocations: req.body.allocations,
    req,
  });
  return sendSuccess(res, payment, 'Payment allocated successfully');
});

export const reversePayment = asyncHandler(async (req, res) => {
  const payment = await svc.reversePayment({
    id: req.params.id,
    reason: req.body.reason,
    req,
  });
  return sendSuccess(res, payment, 'Payment reversed successfully');
});

export const listPayments = asyncHandler(async (req, res) => {
  const result = await svc.listPayments(req.query);
  return sendSuccess(res, result, 'Payments fetched');
});

export const getPaymentById = asyncHandler(async (req, res) => {
  const payment = await svc.getPaymentById(req.params.id);
  return sendSuccess(res, payment, 'Payment receipt loaded');
});
