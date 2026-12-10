/**
 * GET  /api/attendance/reports/people?location=ALL|OFFICE|FACTORY&from=YYYY-MM-DD&to=YYYY-MM-DD
 *      the people the Reports tab lists (all ticked at first)
 * POST /api/attendance/reports/attendance  { from, to, location, employeeIds?, format: json|xlsx|pdf }
 *      attendance for those dates (up to 62 days) and people (all when employeeIds is left out)
 * GET  /api/attendance/reports/monthly?month=YYYY-MM&location=ALL|OFFICE|FACTORY&format=json|xlsx|pdf
 * GET  /api/attendance/reports/early-leave?month=…&location=…&minMinutes=5&minTimes=3&format=json|xlsx|pdf
 *
 * Only the people the signed-in user may see (the same scope as the attendance
 * calendar): HR and admins everyone, a manager their team, an employee themselves.
 */
const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/apiError');
const { getScopedEmployeeIds } = require('../services/scopeService');
const reports = require('../services/attendanceReportService');

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function fileName(base, month, place, ext) {
  return `${base}-${month}${place && place !== 'ALL' ? `-${place.toLowerCase()}` : ''}.${ext}`;
}

function formatOf(req) {
  const f = String(req.query.format || req.body?.format || 'json').toLowerCase();
  return ['xlsx', 'pdf'].includes(f) ? f : 'json';
}

/** attendance-report-2026-12-factory.xlsx, attendance-report-2026-12-01-to-2026-12-10-factory.pdf */
function rangeFileName(base, range, place, ext) {
  const dates = range.wholeMonth ? range.month : `${range.fromKey}-to-${range.toKey}`;
  return `${base}-${dates}${place && place !== 'ALL' ? `-${place.toLowerCase()}` : ''}.${ext}`;
}

/** The people ticked on the Reports tab; null = everyone at the chosen place. */
function tickedPeople(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) throw new ApiError(400, 'employeeIds must be a list.');
  const ids = [...new Set(value.map(String))].filter((id) => mongoose.isValidObjectId(id));
  if (!ids.length) throw new ApiError(400, 'Tick at least one person.');
  if (ids.length > 5000) throw new ApiError(400, 'Too many people in one report.');
  return ids;
}

const scoped = (req) => getScopedEmployeeIds({ user: req.user, employee: req.employee, resource: 'ATTENDANCE' });

exports.people = asyncHandler(async (req, res) => {
  const employeeIds = await scoped(req);
  const range = reports.reportRange({ month: req.query.month, from: req.query.from, to: req.query.to });
  const people = await reports.reportPeople({ tenantId: req.tenantId, employeeIds, range, location: req.query.location });
  res.json({ from: range.fromKey, to: range.toKey, label: range.label, days: range.days, place: reports.placeOf(req.query.location), people });
});

exports.attendance = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const employeeIds = await scoped(req);
  const range = reports.reportRange({ month: body.month, from: body.from, to: body.to });
  const only = tickedPeople(body.employeeIds);
  const report = await reports.attendanceReport({ tenantId: req.tenantId, employeeIds, range, location: body.location, only });
  const format = formatOf(req);
  if (format === 'xlsx') {
    res.setHeader('Content-Type', XLSX_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${rangeFileName('attendance-report', range, report.place, 'xlsx')}"`);
    return res.send(reports.monthlyReportXlsx(report));
  }
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rangeFileName('attendance-report', range, report.place, 'pdf')}"`);
    return reports.writeMonthlyReportPdf(report, res);
  }
  return res.json(reports.monthlyJson(report));
});

exports.monthly = asyncHandler(async (req, res) => {
  const employeeIds = await getScopedEmployeeIds({ user: req.user, employee: req.employee, resource: 'ATTENDANCE' });
  const report = await reports.monthlyReport({ tenantId: req.tenantId, employeeIds, month: req.query.month, location: req.query.location });
  const format = formatOf(req);
  if (format === 'xlsx') {
    res.setHeader('Content-Type', XLSX_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName('attendance-report', report.month, report.place, 'xlsx')}"`);
    return res.send(reports.monthlyReportXlsx(report));
  }
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName('attendance-report', report.month, report.place, 'pdf')}"`);
    return reports.writeMonthlyReportPdf(report, res);
  }
  return res.json(reports.monthlyJson(report));
});

exports.earlyLeave = asyncHandler(async (req, res) => {
  const employeeIds = await getScopedEmployeeIds({ user: req.user, employee: req.employee, resource: 'ATTENDANCE' });
  const report = await reports.earlyLeaveReport({
    tenantId: req.tenantId,
    employeeIds,
    month: req.query.month,
    location: req.query.location,
    minMinutes: req.query.minMinutes ?? 5,
    minTimes: req.query.minTimes ?? 3
  });
  const format = formatOf(req);
  if (format === 'xlsx') {
    res.setHeader('Content-Type', XLSX_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName('left-early', report.month, report.place, 'xlsx')}"`);
    return res.send(reports.earlyLeaveXlsx(report));
  }
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName('left-early', report.month, report.place, 'pdf')}"`);
    return reports.writeEarlyLeavePdf(report, res);
  }
  return res.json(reports.earlyLeaveJson(report));
});
