const router = require('express').Router();
const { auth, requireAbility } = require('../middleware/auth');
const controller = require('../controllers/attendanceController');
const reports = require('../controllers/attendanceReportController');

router.use(auth);
router.get('/', controller.listAttendance);
router.get('/employees', controller.employees);
router.get('/calendar', controller.calendar);
router.get('/team-today', controller.teamToday);
// Month report and "left before the shift ended" report: JSON, Excel (format=xlsx) or PDF (format=pdf).
router.get('/reports/monthly', reports.monthly);
// Attendance for any dates (up to 62 days), office / factory / both, and the people ticked.
router.get('/reports/people', reports.people);
router.post('/reports/attendance', reports.attendance);
router.get('/reports/early-leave', reports.earlyLeave);
router.get('/mobile-state', controller.mobileState);
router.post('/mobile-check-in', controller.mobileCheckIn);
router.post('/mobile-check-out', controller.mobileCheckOut);
router.post('/import-biometric', requireAbility('ATTENDANCE', 'IMPORT', 'SUPER_ADMIN', 'HR_ADMIN'), controller.importBiometric);
router.post('/override', requireAbility('ATTENDANCE', 'OVERRIDE', 'SUPER_ADMIN', 'HR_ADMIN'), controller.overrideAttendance);
router.post('/lop-override', requireAbility('ATTENDANCE', 'OVERRIDE', 'SUPER_ADMIN', 'HR_ADMIN'), controller.overrideLop);
// One change to one day from the calendar. Each action checks its own permission
// (attendance override, shifts, leave approval, corrections) inside the service.
router.post('/day-action', controller.dayAction);
router.post('/evaluate-month', requireAbility('ATTENDANCE', 'EVALUATE', 'SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), controller.evaluateMonth);

module.exports = router;
