import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { apiBase } from '../config';

const TOKEN_KEY = 'jpk_hrms_token';
const DEVICE_KEY = 'jpk_hrms_device_id';
let token = null;
let device = null;
const listeners = new Set();

export async function loadToken() {
  token = await AsyncStorage.getItem(TOKEN_KEY);
  return token;
}

export async function setToken(value) {
  token = value || null;
  if (token) await AsyncStorage.setItem(TOKEN_KEY, token);
  else await AsyncStorage.removeItem(TOKEN_KEY);
}

export function getToken() {
  return token;
}

/**
 * Which phone this is: the Super Admin sees sign-ins by device and can sign one
 * out or block it. On Android the id stays the same even when the app is
 * reinstalled (the phone's Android ID for this app); otherwise a random id kept
 * in the app.
 */
export async function loadDevice() {
  if (device) return device;
  let id = '';
  try {
    const native = Platform.OS === 'android' ? requireOptionalNativeModule('ExpoApplication') : null;
    const androidId = String(native?.androidId || '').replace(/[^A-Za-z0-9]/g, '');
    if (androidId.length >= 6) id = `a-${androidId}`;
  } catch {
    // no Android ID: use the saved id
  }
  if (!id) {
    try {
      id = (await AsyncStorage.getItem(DEVICE_KEY)) || '';
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) {
        id = `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
        await AsyncStorage.setItem(DEVICE_KEY, id);
      }
    } catch {
      id = '';
    }
  }
  const pc = Platform.constants || {};
  const brand = String(pc.Brand || pc.Manufacturer || '').trim();
  const modelName = String(pc.Model || '').trim();
  const model = brand && modelName && !modelName.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand[0].toUpperCase()}${brand.slice(1)} ${modelName}` : modelName;
  const name = String(Constants.deviceName || '').trim();
  const os = Platform.OS === 'android' ? `Android ${pc.Release || Platform.Version}` : Platform.OS === 'ios' ? `iOS ${Platform.Version}` : 'browser';
  const label = [name, model && model.toLowerCase() !== name.toLowerCase() ? model : ''].filter(Boolean).join(' · ') || (Platform.OS === 'web' ? 'HRMS app' : 'Phone');
  device = { id, name: `${label} (${os})` };
  return device;
}

/** 'unauthorized' (signed out elsewhere) and 'password-change-required'. */
export function onAuthEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(type, info) {
  listeners.forEach((fn) => fn(type, info));
}

export class ApiError extends Error {
  constructor(message, { status = 0, code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** JSON request to the HRMS API. Throws ApiError with the server's own message. */
export async function api(path, { method = 'GET', body, timeout = 25000, headers = {} } = {}) {
  const base = apiBase();
  if (!base) throw new ApiError('Set the HRMS server address first.', { code: 'NO_SERVER' });
  const bearer = token;
  const phone = device || (await loadDevice());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        // Names can have any letters: sent URL-encoded.
        ...(phone?.id ? { 'X-Device-Id': phone.id, 'X-Device-Name': encodeURIComponent(phone.name), 'X-Client': `hrms-${Platform.OS}` } : {}),
        ...headers
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
  } catch (error) {
    const slow = error?.name === 'AbortError';
    throw new ApiError(
      slow
        ? 'The HRMS server is taking too long. If it was asleep it may need a minute: try again.'
        : 'Cannot reach the HRMS server. Check your internet connection.',
      { code: slow ? 'TIMEOUT' : 'OFFLINE' }
    );
  } finally {
    clearTimeout(timer);
  }
  // Stay signed in: the server renews a token once it is a day old. Kept only if
  // the app still holds the token this request was sent with.
  const renewed = res.headers.get('x-hrms-token');
  if (renewed && bearer && token === bearer) await setToken(renewed);

  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }

  if (!res.ok) {
    const details = data?.details;
    const code = details && typeof details === 'object' && !Array.isArray(details) ? details.code : undefined;
    const message = data?.message
      || (res.status === 503 || res.status === 502 ? 'The HRMS server is starting up. Try again in a minute.' : `Request failed (${res.status})`);
    // Signed out by the administrator or a blocked phone: the sign-in screen says why.
    // Only for the token the app still holds: a late answer to a request sent with
    // an older token (before a renewal or a password change) signs nobody out.
    if (res.status === 401 && bearer && token === bearer && !path.startsWith('/auth/login') && !path.startsWith('/auth/change-password')) emit('unauthorized', { message, code });
    if (res.status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') emit('password-change-required');
    throw new ApiError(message, { status: res.status, code, details });
  }
  return data;
}

export const get = (path, opts) => api(path, { ...opts, method: 'GET' });
export const post = (path, body = {}, opts) => api(path, { ...opts, method: 'POST', body });
