import { Router } from 'express';
import * as ctrl from './whatsapp.controller.js';

const router = Router();

router.get('/status', ctrl.getBotStatus);
router.get('/qr', ctrl.renderQrPage);
router.post('/logout', ctrl.logoutWhatsApp);
router.get('/', ctrl.verifyWebhook);
router.post('/', ctrl.receiveWebhook);
router.post('/simulate', ctrl.simulateMessage);

export default router;
