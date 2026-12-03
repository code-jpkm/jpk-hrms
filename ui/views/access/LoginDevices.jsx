import React, { useMemo, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import ListSearch from '../../components/ListSearch.jsx';
import { ErrorBox } from '../../components/Ui.jsx';
import { post } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { filterPeople } from '../../utils/personSearch.js';
import '../../styles/devices.css';

/**
 * Super Admin: who is signed in on which device and IP. Sign a device out,
 * block a device for a login (no sign-in there, even with the right password)
 * and unblock it. Access → Logins & devices.
 */

const ROLE = { SUPER_ADMIN: 'Super Admin', HR_ADMIN: 'HR Admin', MANAGER: 'Manager', EMPLOYEE: 'Employee' };
const ENDED = { SIGNED_OUT: 'signed out', SIGNED_OUT_BY_ADMIN: 'signed out by the administrator', DEVICE_BLOCKED: 'blocked', PASSWORD_CHANGED: 'password changed', EXPIRED: 'sign-in expired' };

function when(value) {
  if (!value) return '—';
  const d = new Date(value);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const day = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  return day === today ? `today ${time}` : `${day}, ${time}`;
}

export default function LoginDevices() {
  const { data, error, reload, loading } = useApi('/sessions/devices', []);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('ACTIVE');
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState(null);
  const [blocking, setBlocking] = useState(null);
  const [reason, setReason] = useState('');
  const devices = data?.devices || [];

  const counts = useMemo(() => ({
    active: devices.filter((d) => d.activeSessions > 0).length,
    people: new Set(devices.filter((d) => d.activeSessions > 0).map((d) => d.userId)).size,
    blocked: devices.filter((d) => d.blocked).length,
    all: devices.length
  }), [devices]);

  const shown = useMemo(() => {
    const inView = devices.filter((d) => (view === 'ACTIVE' ? d.activeSessions > 0 : view === 'BLOCKED' ? d.blocked : true));
    return filterPeople(inView, query, (d) => ({ name: d.name, employeeCode: d.employeeCode, department: d.department, designation: d.designation, email: d.email }));
  }, [devices, view, query]);

  const people = useMemo(() => {
    const map = new Map();
    for (const d of shown) {
      if (!map.has(d.userId)) map.set(d.userId, { userId: d.userId, name: d.name, employeeCode: d.employeeCode, role: d.role, department: d.department, devices: [] });
      map.get(d.userId).devices.push(d);
    }
    return [...map.values()];
  }, [shown]);

  async function act(path, body, key) {
    setBusy(key);
    setFailure(null);
    try {
      await post(path, body);
      await reload();
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy('');
    }
  }

  async function confirmBlock(e) {
    e.preventDefault();
    const d = blocking;
    setBlocking(null);
    await act('/sessions/block', { userId: d.userId, deviceId: d.deviceId, reason }, `block:${d.userId}:${d.deviceId}`);
    setReason('');
  }

  return (
    <section className="premium-section-card ld" aria-label="Logins and devices">
      <div className="premium-section-head">
        <div>
          <small>SUPER ADMIN · SECURITY</small>
          <h2>Logins &amp; devices</h2>
          <p>Who is signed in on which device and IP. Sign a device out, or block it: that login can't sign in on it again, even with the right password, until you unblock it.</p>
        </div>
        <button type="button" className="secondary ld-refresh" onClick={() => reload()} disabled={loading}><Icon name="RefreshCw" size={15} /> Refresh</button>
      </div>
      <ErrorBox error={error || failure} />
      <div className="ld-tools">
        <div className="segmented ld-views" role="tablist" aria-label="Which devices">
          <button type="button" className={view === 'ACTIVE' ? 'active' : ''} onClick={() => setView('ACTIVE')}>Signed in <b>{counts.active}</b></button>
          <button type="button" className={view === 'ALL' ? 'active' : ''} onClick={() => setView('ALL')}>All devices <b>{counts.all}</b></button>
          <button type="button" className={view === 'BLOCKED' ? 'active' : ''} onClick={() => setView('BLOCKED')}>Blocked <b>{counts.blocked}</b></button>
        </div>
        <ListSearch value={query} onChange={setQuery} total={devices.length ? new Set(devices.map((d) => d.userId)).size : 0} shown={people.length} />
      </div>
      <p className="ld-summary">{counts.people} {counts.people === 1 ? 'person is' : 'people are'} signed in on {counts.active} device{counts.active === 1 ? '' : 's'}{counts.blocked ? ` · ${counts.blocked} device${counts.blocked === 1 ? '' : 's'} blocked` : ''}.</p>

      {loading && !data ? <p className="ld-empty">Loading sign-ins…</p> : !people.length ? (
        <p className="ld-empty">{query ? `No one matches “${query}”.` : view === 'BLOCKED' ? 'No device is blocked.' : view === 'ACTIVE' ? 'Nobody is signed in right now.' : 'No sign-ins recorded yet.'}</p>
      ) : (
        <div className="ld-people">
          {people.map((p) => (
            <article key={p.userId} className="ld-person">
              <header>
                <div>
                  <b>{p.name}</b>
                  <small>{[p.employeeCode, ROLE[p.role] || p.role, p.department].filter(Boolean).join(' · ')}</small>
                </div>
                {p.devices.some((d) => d.activeSessions > 0 && !d.thisDevice) && (
                  <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Sign ${p.name} out of every device?`)) act('/sessions/sign-out-all', { userId: p.userId }, `all:${p.userId}`); }}>
                    <Icon name="LogOut" size={14} /> Sign out everywhere
                  </button>
                )}
              </header>
              <div className="ld-devices" role="table">
                {p.devices.map((d) => {
                  const key = `${d.userId}:${d.deviceId}`;
                  const phone = d.platform === 'ANDROID' || d.platform === 'IOS';
                  return (
                    <div key={key} className={`ld-device${d.blocked ? ' is-blocked' : d.activeSessions ? ' is-active' : ''}`} role="row">
                      <span className="ld-icon" aria-hidden="true"><Icon name={phone ? 'Smartphone' : 'Monitor'} size={18} /></span>
                      <span className="ld-name">
                        <b>{d.deviceName || 'Unknown device'}</b>
                        {d.thisDevice && <em className="ld-chip is-you">This device</em>}
                        <small>Signed in {when(d.firstSignedInAt)} · last active {when(d.lastSeenAt)}</small>
                      </span>
                      <span className="ld-ip" title={(d.ips || []).join(', ')}>
                        <small>IP</small>
                        <b>{d.lastIp || '—'}</b>
                        {(d.ips || []).length > 1 && <small>+{d.ips.length - 1} other</small>}
                      </span>
                      <span className="ld-state">
                        {d.blocked ? <em className="ld-chip is-blocked"><Icon name="Ban" size={12} /> Blocked</em>
                          : d.activeSessions ? <em className="ld-chip is-on">Signed in{d.activeSessions > 1 ? ` ×${d.activeSessions}` : ''}</em>
                            : <em className="ld-chip">Signed out{d.lastEnded?.reason ? ` (${ENDED[d.lastEnded.reason] || 'ended'})` : ''}</em>}
                        {d.blocked && d.blockReason && <small>{d.blockReason}</small>}
                      </span>
                      <span className="ld-actions">
                        {!d.thisDevice && d.activeSessions > 0 && !d.blocked && (
                          <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => act('/sessions/sign-out', { userId: d.userId, deviceId: d.deviceId }, `out:${key}`)}>
                            <Icon name={busy === `out:${key}` ? 'Loader2' : 'LogOut'} size={14} className={busy === `out:${key}` ? 'spin' : ''} /> Sign out
                          </button>
                        )}
                        {!d.thisDevice && !d.blocked && (
                          <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => { setBlocking(d); setReason(''); }}>
                            <Icon name="Ban" size={14} /> Block
                          </button>
                        )}
                        {d.blocked && (
                          <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => act('/sessions/unblock', { userId: d.userId, deviceId: d.deviceId }, `unblock:${key}`)}>
                            <Icon name="Unlock" size={14} /> Unblock
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      )}
      <p className="ld-hint">Phones with the old HRMS app can't be told apart from each other: blocking one blocks that login on every phone with the old app until it is updated.</p>

      {blocking && (
        <div className="ld-dialog-back" role="presentation" onClick={() => setBlocking(null)}>
          <form className="ld-dialog" role="dialog" aria-label="Block this device" onSubmit={confirmBlock} onClick={(e) => e.stopPropagation()}>
            <h3><Icon name="Ban" size={18} /> Block this device?</h3>
            <p><b>{blocking.name}</b> is signed out of <b>{blocking.deviceName || 'this device'}</b> now and can't sign in on it again — even with the right password — until you unblock it here.</p>
            <label className="ld-reason">
              <span>Reason (optional, for the record)</span>
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. second phone, not allowed" autoFocus />
            </label>
            <div className="ld-dialog-buttons">
              <button type="button" className="secondary" onClick={() => setBlocking(null)}>Cancel</button>
              <button type="submit" className="danger">Block device</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
