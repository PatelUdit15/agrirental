import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as svc from './masterData.service.js';

export const getLocations = asyncHandler(async (_req, res) => {
  return sendSuccess(res, svc.getLocationsCatalog(), 'States and districts loaded');
});

export const getVillages = asyncHandler(async (req, res) => {
  const items = await svc.listVillages(req.query);
  return sendSuccess(res, { items }, 'Villages loaded');
});

export const createVillage = asyncHandler(async (req, res) => {
  const row = await svc.createVillage({ data: req.body, req });
  return sendSuccess(res, row, 'Village created', 201);
});

export const updateVillage = asyncHandler(async (req, res) => {
  const row = await svc.updateVillage({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, row, 'Village updated');
});

export const getConversions = asyncHandler(async (req, res) => {
  const items = await svc.listConversions(req.query);
  return sendSuccess(res, { items }, 'Area conversion rules loaded');
});

export const createConversion = asyncHandler(async (req, res) => {
  const row = await svc.createConversion({ data: req.body, req });
  return sendSuccess(res, row, 'Conversion rule created', 201);
});

export const updateConversion = asyncHandler(async (req, res) => {
  const row = await svc.updateConversion({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, row, 'Conversion rule updated');
});

export const convertArea = asyncHandler(async (req, res) => {
  const result = await svc.convertAreaValue(req.body);
  return sendSuccess(res, result, 'Area converted to acres');
});

export const getSeasons = asyncHandler(async (_req, res) => {
  const items = await svc.listSeasons();
  return sendSuccess(res, { items }, 'Farming seasons loaded');
});

export const createSeason = asyncHandler(async (req, res) => {
  const row = await svc.createSeason({ data: req.body, req });
  return sendSuccess(res, row, 'Season created', 201);
});

export const updateSeason = asyncHandler(async (req, res) => {
  const row = await svc.updateSeason({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, row, 'Season updated');
});

export const getCrops = asyncHandler(async (req, res) => {
  const items = await svc.listCrops(req.query);
  return sendSuccess(res, { items }, 'Crops loaded');
});

export const createCrop = asyncHandler(async (req, res) => {
  const row = await svc.createCrop({ data: req.body, req });
  return sendSuccess(res, row, 'Crop created', 201);
});

export const updateCrop = asyncHandler(async (req, res) => {
  const row = await svc.updateCrop({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, row, 'Crop updated');
});

export const getEquipmentCategories = asyncHandler(async (_req, res) => {
  const items = await svc.listEquipmentCategories();
  return sendSuccess(res, { items }, 'Equipment categories loaded');
});

export const createEquipmentCategory = asyncHandler(async (req, res) => {
  const row = await svc.createEquipmentCategory({ data: req.body, req });
  return sendSuccess(res, row, 'Equipment category created', 201);
});

export const updateEquipmentCategory = asyncHandler(async (req, res) => {
  const row = await svc.updateEquipmentCategory({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, row, 'Equipment category updated');
});
