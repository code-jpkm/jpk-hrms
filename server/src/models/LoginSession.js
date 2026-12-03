const mongoose = require('mongoose');

/**
 * One sign-in on one device: the HRMS token carries its `sid`. Ended by the
 * person signing out, by the Super Admin ("Sign out" on a device) or by
 * blocking the device; an ended session's token no longer works.
 *
 * Tokens from before sessions were recorded have no `sid`: they get a session
 * on their first request, keyed by a hash of the token (`legacy: true`).
 */
const loginSessionSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  sid: { type: String, required: true, unique: true },
  deviceId: { type: String, required: true },
  deviceName: String,
  platform: { type: String, enum: ['WEB', 'ANDROID', 'IOS', 'OTHER'], default: 'OTHER' },
  userAgent: String,
  ip: String,
  lastIp: String,
  signedInAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  // When this device's token runs out (it must sign in again after that).
  expiresAt: Date,
  legacy: { type: Boolean, default: false },
  endedAt: Date,
  endReason: { type: String, enum: ['SIGNED_OUT', 'SIGNED_OUT_BY_ADMIN', 'DEVICE_BLOCKED', 'PASSWORD_CHANGED'] },
  endedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

loginSessionSchema.index({ tenantId: 1, userId: 1, deviceId: 1 });
loginSessionSchema.index({ tenantId: 1, lastSeenAt: -1 });
// Sign-ins not used for 180 days are forgotten (their tokens ran out long before).
loginSessionSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

module.exports = mongoose.model('LoginSession', loginSessionSchema);
