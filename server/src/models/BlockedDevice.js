const mongoose = require('mongoose');

/**
 * A device the Super Admin blocked for one login: that login can't sign in on
 * it again, even with the right password, until the Super Admin unblocks it.
 * Other people can still sign in on the same device.
 */
const blockedDeviceSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  deviceId: { type: String, required: true },
  // What the device looked like when it was blocked, for the list.
  deviceName: String,
  platform: String,
  lastIp: String,
  reason: String,
  blockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  blockedAt: { type: Date, default: Date.now }
}, { timestamps: true });

blockedDeviceSchema.index({ tenantId: 1, userId: 1, deviceId: 1 }, { unique: true });

module.exports = mongoose.model('BlockedDevice', blockedDeviceSchema);
