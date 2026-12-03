const express = require('express');
const controller = require('../controllers/sessionController');
const { auth } = require('../middleware/auth');
const ApiError = require('../utils/apiError');

const router = express.Router();

// Only the Super Admin sees logins and devices, and signs out or blocks them.
const superAdminOnly = (req, res, next) => (req.user?.role === 'SUPER_ADMIN' ? next() : next(new ApiError(403, 'Only the Super Admin can see or change logins and devices.')));

router.use(auth, superAdminOnly);
// Every device each person signed in on: device, IP, last active, signed in / blocked.
router.get('/devices', controller.devices);
// Sign one device out (its token stops working).
router.post('/sign-out', controller.signOut);
// Sign a person out of every device.
router.post('/sign-out-all', controller.signOutAll);
// Block a device for a login: no sign-in there, even with the right password.
router.post('/block', controller.block);
// Let the login sign in on that device again.
router.post('/unblock', controller.unblock);

module.exports = router;
