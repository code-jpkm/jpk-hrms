/**
 * Who is signed in, on which device and from which IP — and the Super Admin's
 * controls: sign a device out, block a device (that login can't sign in there
 * again, even with the right password) and unblock it.
 *
 * A device is what the browser or the phone app says it is (`X-Device-Id`, a
 * random id kept in the browser; on Android phones the phone's own id for the
 * app, which stays the same when the app is reinstalled). Older apps and
 * browsers send none: they are told apart by their browser details ("ua-…").
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const ApiError = require('../utils/apiError');
const LoginSession = require('../models/LoginSession');
const BlockedDevice = require('../models/BlockedDevice');
const { createCache } = require('./memoCache');

const sessionCache = createCache({ ttlMs: Number(process.env.SESSION_CACHE_MS ?? 15000), max: 5000 });
const HEARTBEAT_MS = 60 * 1000;

const ENDED_MESSAGE = {
  SIGNED_OUT: 'You signed out on this device. Please sign in again.',
  SIGNED_OUT_BY_ADMIN: 'You were signed out of this device by the administrator. Please sign in again.',
  DEVICE_BLOCKED: 'This device is blocked for your HRMS login. Please contact your administrator.',
  PASSWORD_CHANGED: 'Your password was changed. Please sign in again.'
};
const BLOCKED_MESSAGE = 'This device is blocked for your HRMS login. Please contact your administrator.';

const sha = (text, n = 32) => crypto.createHash('sha256').update(String(text || '')).digest('hex').slice(0, n);
const clean = (value, max) => String(value || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

function clientIp(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || '').trim();
  return ip.replace(/^::ffff:/, '') || 'unknown';
}

/** "Chrome on Windows", "Safari on iPhone", "HRMS phone app on Android". */
function describeAgent(ua) {
  const s = String(ua || '');
  let os = 'Unknown system';
  if (/android/i.test(s)) os = 'Android';
  else if (/iphone/i.test(s)) os = 'iPhone';
  else if (/ipad/i.test(s)) os = 'iPad';
  else if (/windows/i.test(s)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(s)) os = 'Mac';
  else if (/cros/i.test(s)) os = 'Chromebook';
  else if (/linux/i.test(s)) os = 'Linux';
  let app = null;
  if (/okhttp|expo|reactnative|react-native|cfnetwork|darwin/i.test(s) && !/mozilla/i.test(s)) app = 'HRMS phone app';
  else if (/edg\//i.test(s)) app = 'Edge';
  else if (/samsungbrowser/i.test(s)) app = 'Samsung Internet';
  else if (/opr\/|opera/i.test(s)) app = 'Opera';
  else if (/firefox|fxios/i.test(s)) app = 'Firefox';
  else if (/chrome|crios/i.test(s)) app = 'Chrome';
  else if (/safari/i.test(s)) app = 'Safari';
  if (app === 'HRMS phone app' && os === 'Unknown system') os = /cfnetwork|darwin/i.test(s) ? 'iPhone' : 'Android';
  const platform = app === 'HRMS phone app'
    ? (os === 'iPhone' ? 'IOS' : 'ANDROID')
    : (/android/i.test(s) ? 'ANDROID' : /iphone|ipad/i.test(s) ? 'IOS' : 'WEB');
  return { name: `${app || 'Browser'} on ${os}`, platform };
}

/** The device a request comes from. */
function deviceFromRequest(req) {
  const ua = clean(req.headers['user-agent'], 400);
  const sent = clean(req.headers['x-device-id'], 80);
  const deviceId = /^[A-Za-z0-9_-]{8,80}$/.test(sent) ? `d-${sent}` : `ua-${sha(ua, 16)}`;
  const described = describeAgent(ua);
  const client = clean(req.headers['x-client'], 40).toLowerCase();
  const platform = client.includes('android') ? 'ANDROID' : client.includes('ios') ? 'IOS' : described.platform;
  // The phone app sends its name URL-encoded (names can have any letters).
  let named = String(req.headers['x-device-name'] || '');
  try { named = decodeURIComponent(named); } catch (_) { /* keep as sent */ }
  const given = clean(named, 80);
  let deviceName = given || described.name;
  if (platform === 'ANDROID' && client.includes('hrms') && given) deviceName = `HRMS app · ${given}`;
  if (!sent && described.name.startsWith('HRMS phone app')) deviceName = `${described.name} (older app version)`;
  return { deviceId, deviceName, platform, userAgent: ua, ip: clientIp(req), identified: deviceId.startsWith('d-') };
}

async function isBlocked(tenantId, userId, deviceId) {
  return Boolean(await BlockedDevice.exists({ tenantId, userId, deviceId }));
}

/** Ends sessions (sign out); the cache forgets them so the next request is refused. */
async function endSessions(filter, { reason, by } = {}) {
  const query = { ...filter, endedAt: { $exists: false } };
  const ended = await LoginSession.find(query).select('sid').lean();
  if (!ended.length) return 0;
  await LoginSession.updateMany(
    { _id: { $in: ended.map((s) => s._id) } },
    { $set: { endedAt: new Date(), endReason: reason, ...(by ? { endedBy: by } : {}) } }
  );
  ended.forEach((s) => sessionCache.delete(s.sid));
  return ended.length;
}

/** After the password matched: a new session, or 403 when this device is blocked. */
async function startSession(req, user) {
  const device = deviceFromRequest(req);
  if (await isBlocked(user.tenantId, user._id, device.deviceId)) {
    throw new ApiError(403, BLOCKED_MESSAGE, { code: 'DEVICE_BLOCKED' });
  }
  const now = new Date();
  const sid = crypto.randomBytes(18).toString('base64url');
  await LoginSession.create({
    tenantId: user.tenantId,
    userId: user._id,
    sid,
    deviceId: device.deviceId,
    deviceName: device.deviceName,
    platform: device.platform,
    userAgent: device.userAgent,
    ip: device.ip,
    lastIp: device.ip,
    signedInAt: now,
    lastSeenAt: now
  });
  // A browser or phone keeps one sign-in: signing in again there replaces the
  // older one. (Devices without their own id are only told apart roughly, so
  // theirs are left alone.)
  if (device.identified) {
    await endSessions({ tenantId: user.tenantId, userId: user._id, deviceId: device.deviceId, sid: { $ne: sid } }, { reason: 'SIGNED_OUT' });
  }
  return sid;
}

/** The token just issued for a session: until when it works. */
async function noteExpiry(sid, expSeconds) {
  if (!sid || !expSeconds) return;
  await LoginSession.updateOne({ sid }, { $set: { expiresAt: new Date(expSeconds * 1000) } }, { timestamps: false });
}

const sidOf = (payload, token) => payload?.sid || `legacy-${sha(token)}`;

/** The sign-in token: sid is this device's session, so it can be signed out on its own. */
function signToken(user, sid) {
  return jwt.sign(
    { sub: user._id, role: user.role, tenantId: user.tenantId, ...(sid ? { sid } : {}) },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

// A token in use is swapped for a fresh one once it is a day old, so a sign-in
// never runs out while the person keeps using the HRMS (website or app).
const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;
const RENEWED_HEADER = 'X-HRMS-Token';

function renewIfOld(req, res, { payload, user }) {
  const sid = req.loginSession?.sid;
  if (!sid || !payload?.iat || res.headersSent) return null;
  if (Date.now() - payload.iat * 1000 < RENEW_AFTER_MS) return null;
  const fresh = signToken(user, sid);
  res.set(RENEWED_HEADER, fresh);
  noteExpiry(sid, jwt.decode(fresh)?.exp).catch(() => {});
  return fresh;
}

/**
 * Every signed-in request: the session must not have ended. Tokens from before
 * sessions existed get theirs now. Keeps "last active" and the IP fresh about
 * once a minute.
 */
async function checkSession(req, { payload, token, user }) {
  const sid = sidOf(payload, token);
  let session = sessionCache.get(sid);
  if (!session) {
    let doc = await LoginSession.findOne({ sid }).lean();
    if (!doc && !payload?.sid) {
      const device = deviceFromRequest(req);
      const signedInAt = payload?.iat ? new Date(payload.iat * 1000) : new Date();
      const expiresAt = payload?.exp ? new Date(payload.exp * 1000) : undefined;
      if (await isBlocked(user.tenantId, user._id, device.deviceId)) {
        throw new ApiError(401, BLOCKED_MESSAGE, { code: 'DEVICE_BLOCKED' });
      }
      doc = await LoginSession.findOneAndUpdate(
        { sid },
        {
          $setOnInsert: {
            tenantId: user.tenantId,
            userId: user._id,
            sid,
            deviceId: device.deviceId,
            deviceName: device.deviceName,
            platform: device.platform,
            userAgent: device.userAgent,
            ip: device.ip,
            lastIp: device.ip,
            signedInAt,
            lastSeenAt: new Date(),
            expiresAt,
            legacy: true
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).lean();
    }
    if (!doc) throw new ApiError(401, 'Please sign in again.', { code: 'SESSION_ENDED' });
    session = {
      _id: String(doc._id),
      sid,
      userId: String(doc.userId),
      deviceId: doc.deviceId,
      endedAt: doc.endedAt || null,
      endReason: doc.endReason || null,
      lastSeenAt: doc.lastSeenAt ? new Date(doc.lastSeenAt).getTime() : 0,
      lastIp: doc.lastIp || doc.ip || ''
    };
    sessionCache.set(sid, session);
  }
  if (String(session.userId) !== String(user._id)) throw new ApiError(401, 'Please sign in again.', { code: 'SESSION_ENDED' });
  if (session.endedAt) {
    throw new ApiError(401, ENDED_MESSAGE[session.endReason] || 'Please sign in again.', {
      code: session.endReason === 'DEVICE_BLOCKED' ? 'DEVICE_BLOCKED' : 'SESSION_ENDED'
    });
  }
  const ip = clientIp(req);
  // The HR chat's own calls come from this server (127.0.0.1): not the person's IP.
  const own = /^(127\.|::1$|unknown$)/.test(ip);
  const now = Date.now();
  if (now - session.lastSeenAt >= HEARTBEAT_MS || (!own && ip !== session.lastIp)) {
    session.lastSeenAt = now;
    const set = { lastSeenAt: new Date(now) };
    if (!own) { session.lastIp = ip; set.lastIp = ip; }
    LoginSession.updateOne({ sid }, { $set: set }, { timestamps: false }).catch(() => {});
  }
  req.loginSession = session;
  return session;
}

async function signOutHere(req) {
  if (!req.loginSession) return 0;
  return endSessions({ sid: req.loginSession.sid }, { reason: 'SIGNED_OUT', by: req.user._id });
}

/**
 * Every device each person has signed in on (newest first), with the active
 * sessions, the last IP and whether the device is blocked.
 */
async function listDevices(tenantId, { userId } = {}) {
  const match = { tenantId, ...(userId ? { userId } : {}) };
  const sessions = await LoginSession.find(match).sort({ lastSeenAt: -1 }).limit(5000).lean();
  const blocked = await BlockedDevice.find(match).lean();
  const blockedKey = new Map(blocked.map((b) => [`${b.userId}|${b.deviceId}`, b]));
  const devices = new Map();
  const now = Date.now();
  // A token that ran out (never signed out) is not signed in any more.
  const ranOut = (s) => !s.endedAt && s.expiresAt && new Date(s.expiresAt).getTime() <= now;
  for (const s of sessions) {
    const key = `${s.userId}|${s.deviceId}`;
    let d = devices.get(key);
    if (!d) {
      d = {
        userId: String(s.userId),
        deviceId: s.deviceId,
        deviceName: s.deviceName,
        platform: s.platform,
        identified: s.deviceId.startsWith('d-'),
        lastIp: s.lastIp || s.ip,
        lastSeenAt: s.lastSeenAt,
        firstSignedInAt: s.signedInAt,
        sessions: 0,
        activeSessions: 0,
        ips: [],
        lastEnded: null
      };
      devices.set(key, d);
    }
    d.sessions += 1;
    if (!s.endedAt && !ranOut(s)) d.activeSessions += 1;
    if (s.signedInAt && (!d.firstSignedInAt || s.signedInAt < d.firstSignedInAt)) d.firstSignedInAt = s.signedInAt;
    for (const ip of [s.lastIp, s.ip]) if (ip && !d.ips.includes(ip) && d.ips.length < 5) d.ips.push(ip);
    if (!d.lastEnded && s.endedAt) d.lastEnded = { at: s.endedAt, reason: s.endReason };
    else if (!d.lastEnded && ranOut(s)) d.lastEnded = { at: s.expiresAt, reason: 'EXPIRED' };
  }
  for (const b of blocked) {
    const key = `${b.userId}|${b.deviceId}`;
    if (!devices.has(key)) {
      devices.set(key, {
        userId: String(b.userId),
        deviceId: b.deviceId,
        deviceName: b.deviceName,
        platform: b.platform,
        identified: b.deviceId.startsWith('d-'),
        lastIp: b.lastIp,
        lastSeenAt: null,
        firstSignedInAt: null,
        sessions: 0,
        activeSessions: 0,
        ips: b.lastIp ? [b.lastIp] : [],
        lastEnded: null
      });
    }
  }
  return [...devices.values()].map((d) => {
    const b = blockedKey.get(`${d.userId}|${d.deviceId}`);
    return { ...d, blocked: Boolean(b), blockedAt: b?.blockedAt || null, blockReason: b?.reason || '', blockedBy: b?.blockedBy ? String(b.blockedBy) : null };
  });
}

async function blockDevice({ tenantId, userId, deviceId, reason, by }) {
  const last = await LoginSession.findOne({ tenantId, userId, deviceId }).sort({ lastSeenAt: -1 }).lean();
  await BlockedDevice.findOneAndUpdate(
    { tenantId, userId, deviceId },
    { $set: { deviceName: last?.deviceName, platform: last?.platform, lastIp: last?.lastIp || last?.ip, reason: clean(reason, 300), blockedBy: by, blockedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const ended = await endSessions({ tenantId, userId, deviceId }, { reason: 'DEVICE_BLOCKED', by });
  return { ended, deviceName: last?.deviceName || 'this device' };
}

async function unblockDevice({ tenantId, userId, deviceId }) {
  const res = await BlockedDevice.deleteOne({ tenantId, userId, deviceId });
  return res.deletedCount || 0;
}

module.exports = {
  deviceFromRequest, describeAgent, clientIp, startSession, checkSession, endSessions, signOutHere,
  listDevices, blockDevice, unblockDevice, isBlocked, sidOf, noteExpiry, sessionCache, BLOCKED_MESSAGE,
  signToken, renewIfOld, RENEWED_HEADER, RENEW_AFTER_MS
};
