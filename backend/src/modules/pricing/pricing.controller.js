import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as svc from './pricing.service.js';

export const getRentalServices = asyncHandler(async (_req, res) => {
  const data = await svc.listRentalServices();
  return sendSuccess(res, data, 'Rental services and rate history loaded');
});

export const createRentalService = asyncHandler(async (req, res) => {
  const result = await svc.createRentalService({ data: req.body, req });
  return sendSuccess(res, result, 'Rental service and pricing added', 201);
});

export const updateRentalServiceRate = asyncHandler(async (req, res) => {
  const result = await svc.updateRentalServiceRate({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, result, 'Rental service rate updated; historical rate snapshot preserved');
});

export const getGroupPricing = asyncHandler(async (_req, res) => {
  const data = await svc.listGroupPricing();
  return sendSuccess(res, data, 'Group pricing loaded');
});

export const createGroupRate = asyncHandler(async (req, res) => {
  const row = await svc.createGroupRate({ data: req.body, req });
  return sendSuccess(res, row, 'Group rate created', 201);
});

export const updateGroupRate = asyncHandler(async (req, res) => {
  const row = await svc.updateGroupRate({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, row, 'Group rate updated');
});

export const getContracts = asyncHandler(async (_req, res) => {
  return sendSuccess(res, svc.getIntegrationContractsSummary(), 'Integration contracts summary loaded');
});
