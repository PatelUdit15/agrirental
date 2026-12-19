import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import * as ctrl from './masterData.controller.js';
import {
  createVillageSchema,
  updateVillageSchema,
  createConversionSchema,
  updateConversionSchema,
  convertAreaSchema,
  createSeasonSchema,
  updateSeasonSchema,
  createCropSchema,
  updateCropSchema,
  createEquipmentCategorySchema,
  updateEquipmentCategorySchema,
} from './masterData.validation.js';

const router = Router();
router.use(authenticate);

// Locations catalog (Madhya Pradesh & Gujarat districts)
router.get('/locations', requirePermissions('admin:settings:read'), ctrl.getLocations);

// Villages (reuses live `villages` + `village_travel_times`)
router.get('/villages', requirePermissions('admin:settings:read'), ctrl.getVillages);
router.post('/villages', requirePermissions('admin:settings:write'), validate({ body: createVillageSchema }), ctrl.createVillage);
router.patch('/villages/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateVillageSchema }), ctrl.updateVillage);

// Area conversion rules (reuses live `unit_conversions`)
router.get('/area-conversions', requirePermissions('admin:settings:read'), ctrl.getConversions);
router.post('/area-conversions', requirePermissions('admin:settings:write'), validate({ body: createConversionSchema }), ctrl.createConversion);
router.patch('/area-conversions/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateConversionSchema }), ctrl.updateConversion);
router.post('/area-conversions/convert', requirePermissions('admin:settings:read'), validate({ body: convertAreaSchema }), ctrl.convertArea);

// Farming seasons & crops (new additive `seasons` + `crops` tables)
router.get('/seasons', requirePermissions('admin:settings:read'), ctrl.getSeasons);
router.post('/seasons', requirePermissions('admin:settings:write'), validate({ body: createSeasonSchema }), ctrl.createSeason);
router.patch('/seasons/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateSeasonSchema }), ctrl.updateSeason);

router.get('/crops', requirePermissions('admin:settings:read'), ctrl.getCrops);
router.post('/crops', requirePermissions('admin:settings:write'), validate({ body: createCropSchema }), ctrl.createCrop);
router.patch('/crops/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateCropSchema }), ctrl.updateCrop);

// Equipment categories (reuses live `equipment_types`; physical equipment remains in Rohit's module)
router.get('/equipment-categories', requirePermissions('admin:settings:read'), ctrl.getEquipmentCategories);
router.post('/equipment-categories', requirePermissions('admin:settings:write'), validate({ body: createEquipmentCategorySchema }), ctrl.createEquipmentCategory);
router.patch('/equipment-categories/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateEquipmentCategorySchema }), ctrl.updateEquipmentCategory);

export default router;
