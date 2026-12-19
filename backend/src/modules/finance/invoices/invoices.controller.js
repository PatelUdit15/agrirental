import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './invoices.service.js';

export const createInvoice = asyncHandler(async (req, res) => {
  const invoice = await svc.createInvoice({ data: req.body, req });
  return sendSuccess(res, invoice, 'Invoice generated successfully', 201);
});

export const listInvoices = asyncHandler(async (req, res) => {
  const result = await svc.listInvoices(req.query);
  return sendSuccess(res, result, 'Invoices fetched');
});

export const getInvoiceById = asyncHandler(async (req, res) => {
  const invoice = await svc.getInvoiceById(req.params.id);
  return sendSuccess(res, invoice, 'Invoice loaded');
});

export const adjustInvoice = asyncHandler(async (req, res) => {
  const result = await svc.createInvoiceAdjustment({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, result, 'Invoice adjustment recorded', 201);
});

export const cancelInvoice = asyncHandler(async (req, res) => {
  const result = await svc.cancelInvoice({ id: req.params.id, reason: req.body.reason, req });
  return sendSuccess(res, result, 'Invoice cancelled');
});
