const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/apiError');
const User = require('../models/User');
const Employee = require('../models/Employee');
const RuleAudit = require('../models/RuleAudit');
const { listDevices, endSessions, blockDevice, unblockDevice } = require('../services/loginSessionService');

/**
 * Access → Logins & devices (Super Admin only): who is signed in on which
 * device and IP; sign a device out; block a device for a login (that login
 * can't sign in there again, even with the right password) and unblock it.
 */

const idOf = (value, what) => {
  const id = String(value || '');
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, `Choose the ${what}.`);
  return id;
};
const deviceIdOf = (value) => {
  const id = String(value || '');
  if (!/^(d|ua)-[A-Za-z0-9_-]{6,90}$/.test(id)) throw new ApiError(400, 'Choose the device.');
  return id;
};

async function personFor(tenantId, userId) {
  const user = await User.findOne({ _id: userId, tenantId }).lean();
  if (!user) throw new ApiError(404, 'That login was not found.');
  const employee = await Employee.findOne({ tenantId, userId }).select('firstName lastName employeeCode').lean();
  const name = employee ? `${employee.firstName || ''} ${employee.lastName || ''}`.trim() : user.name;
  return { user, name: name || user.email, code: employee?.employeeCode || '' };
}

function isOwnCurrentDevice(req, userId, deviceId) {
  return String(userId) === String(req.user._id) && req.loginSession?.deviceId === deviceId;
}

exports.devices = asyncHandler(async (req, res) => {
  const devices = await listDevices(req.tenantId, req.query.userId && mongoose.isValidObjectId(req.query.userId) ? { userId: req.query.userId } : {});
  const userIds = [...new Set(devices.map((d) => d.userId))];
  const [users, employees] = await Promise.all([
    User.find({ tenantId: req.tenantId, _id: { $in: userIds } }).select('name email role status').lean(),
    Employee.find({ tenantId: req.tenantId, userId: { $in: userIds } }).select('userId firstName lastName employeeCode department designation workLocation').lean()
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const empByUser = new Map(employees.map((e) => [String(e.userId), e]));
  const rows = devices.map((d) => {
    const u = userById.get(d.userId);
    const e = empByUser.get(d.userId);
    return {
      ...d,
      name: e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : (u?.name || u?.email || 'Login'),
      employeeCode: e?.employeeCode || '',
      department: e?.department || '',
      designation: e?.designation || '',
      email: u?.email || '',
      role: u?.role || '',
      loginStatus: u?.status || '',
      thisDevice: String(d.userId) === String(req.user._id) && req.loginSession?.deviceId === d.deviceId
    };
  }).sort((a, b) => (b.activeSessions > 0) - (a.activeSessions > 0) || new Date(b.lastSeenAt || 0) - new Date(a.lastSeenAt || 0));
  res.json({ devices: rows, currentDeviceId: req.loginSession?.deviceId || null });
});

exports.signOut = asyncHandler(async (req, res) => {
  const userId = idOf(req.body?.userId, 'person');
  const deviceId = deviceIdOf(req.body?.deviceId);
  if (isOwnCurrentDevice(req, userId, deviceId)) throw new ApiError(400, 'This is the device you are using. Use Sign out in your own menu.');
  const person = await personFor(req.tenantId, userId);
  const ended = await endSessions({ tenantId: req.tenantId, userId, deviceId }, { reason: 'SIGNED_OUT_BY_ADMIN', by: req.user._id });
  await RuleAudit.create({ tenantId: req.tenantId, module: 'ACCESS', action: 'DEVICE_SIGNED_OUT', targetId: String(userId), after: { deviceId, ended }, changedBy: req.user._id });
  res.json({ ended, message: ended ? `${person.name} is signed out of that device.` : `${person.name} was not signed in on that device.` });
});

exports.signOutAll = asyncHandler(async (req, res) => {
  const userId = idOf(req.body?.userId, 'person');
  const person = await personFor(req.tenantId, userId);
  const filter = { tenantId: req.tenantId, userId };
  // Your own: every other device, not this one.
  if (String(userId) === String(req.user._id) && req.loginSession?.sid) filter.sid = { $ne: req.loginSession.sid };
  const ended = await endSessions(filter, { reason: 'SIGNED_OUT_BY_ADMIN', by: req.user._id });
  await RuleAudit.create({ tenantId: req.tenantId, module: 'ACCESS', action: 'ALL_DEVICES_SIGNED_OUT', targetId: String(userId), after: { ended }, changedBy: req.user._id });
  res.json({ ended, message: ended ? `${person.name} is signed out of ${ended} sign-in${ended === 1 ? '' : 's'}.` : `${person.name} was not signed in anywhere else.` });
});

exports.block = asyncHandler(async (req, res) => {
  const userId = idOf(req.body?.userId, 'person');
  const deviceId = deviceIdOf(req.body?.deviceId);
  if (isOwnCurrentDevice(req, userId, deviceId)) throw new ApiError(400, 'You can\'t block the device you are using.');
  const person = await personFor(req.tenantId, userId);
  const { ended, deviceName } = await blockDevice({ tenantId: req.tenantId, userId, deviceId, reason: req.body?.reason, by: req.user._id });
  await RuleAudit.create({ tenantId: req.tenantId, module: 'ACCESS', action: 'DEVICE_BLOCKED', targetId: String(userId), after: { deviceId, deviceName, ended }, reason: String(req.body?.reason || '').slice(0, 300), changedBy: req.user._id });
  res.json({ ended, message: `${deviceName} is blocked for ${person.name}. They can't sign in on it until you unblock it.` });
});

exports.unblock = asyncHandler(async (req, res) => {
  const userId = idOf(req.body?.userId, 'person');
  const deviceId = deviceIdOf(req.body?.deviceId);
  const person = await personFor(req.tenantId, userId);
  const removed = await unblockDevice({ tenantId: req.tenantId, userId, deviceId });
  if (!removed) throw new ApiError(404, 'That device is not blocked.');
  await RuleAudit.create({ tenantId: req.tenantId, module: 'ACCESS', action: 'DEVICE_UNBLOCKED', targetId: String(userId), after: { deviceId }, changedBy: req.user._id });
  res.json({ message: `Unblocked. ${person.name} can sign in on that device again.` });
});
