import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import Icon from '../../components/Icon.jsx';
import ListSearch from '../../components/ListSearch.jsx';
import { filterPeople } from '../../utils/personSearch.js';
import { api } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';

/**
 * Attendance report download (Attendance → Reports): factory, office or both;
 * any dates (up to 62 days); everyone at that place is ticked, untick anyone
 * to leave them out. Excel or PDF.
 */

const WHO = [
  ['FACTORY', 'Factory', 'Factory'],
  ['OFFICE', 'Office', 'Building2'],
  ['ALL', 'Both', 'Users']
];
const WHO_WORDS = { FACTORY: 'factory', OFFICE: 'office', ALL: 'office and factory' };
const MAX_DAYS = 62;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOf = (key) => {
  const [y, m, d] = String(key || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
};
const placeOf = (place) => (place === 'OFFICE' || place === 'FACTORY' ? place : 'ALL');

/** A month's dates: the 1st to the last day, or to today for the month we are in. */
function monthDates(month) {
  const [y, m] = String(month).split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const last = new Date(y, m, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return { from: keyOf(first), to: keyOf(today >= first && today < last ? today : last) };
}

function daysIn(from, to) {
  const a = dayOf(from);
  const b = dayOf(to);
  return a && b && b >= a ? Math.round((b - a) / 86400000) + 1 : 0;
}

/** "1 Dec – 10 Dec 2026", "26 Dec 2026 – 5 Jan 2027" */
function datesLabel(from, to) {
  const a = dayOf(from);
  const b = dayOf(to);
  if (!a || !b) return '';
  const short = (d, year) => `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ''}`;
  if (from === to) return short(a, true);
  return `${short(a, a.getFullYear() !== b.getFullYear())} – ${short(b, true)}`;
}

/** attendance-report-2026-12-01-to-2026-12-10-factory.xlsx (the whole month: attendance-report-2026-12-factory.xlsx) */
function fileName(from, to, where, ext) {
  const a = dayOf(from);
  const b = dayOf(to);
  const wholeMonth = a.getDate() === 1 && from.slice(0, 7) === to.slice(0, 7) && b.getDate() === new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate();
  const dates = wholeMonth ? from.slice(0, 7) : `${from}-to-${to}`;
  return `attendance-report-${dates}${where !== 'ALL' ? `-${where.toLowerCase()}` : ''}.${ext}`;
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function AttendanceReportCard({ month, place }) {
  const [where, setWhere] = useState(placeOf(place));
  useEffect(() => { setWhere(placeOf(place)); }, [place]);
  const [dates, setDates] = useState(() => monthDates(month));
  useEffect(() => { setDates(monthDates(month)); }, [month]);

  const days = daysIn(dates.from, dates.to);
  const datesProblem = !dates.from || !dates.to ? 'Choose both dates.'
    : !days ? 'The "To" date is before the "From" date.'
      : days > MAX_DAYS ? `Choose up to ${MAX_DAYS} days at a time (these dates are ${days} days).` : '';
  const peoplePath = datesProblem ? '' : `/attendance/reports/people?location=${where}&from=${dates.from}&to=${dates.to}`;
  const { data, loading, error } = useApi(peoplePath, [peoplePath], { skeleton: false });
  const people = useMemo(() => (data && data.place === where ? data.people || [] : []), [data, where]);

  // Everyone at the place is ticked; the people unticked are remembered until the place changes.
  const [unticked, setUnticked] = useState(() => new Set());
  useEffect(() => { setUnticked(new Set()); }, [where]);
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterPeople(people, query), [people, query]);
  const chosen = people.filter((p) => !unticked.has(p.employeeId));
  const searching = query.trim() !== '';
  const [busy, setBusy] = useState('');

  const toggle = (id) => setUnticked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const tick = (list, on) => setUnticked((prev) => {
    const next = new Set(prev);
    for (const p of list) {
      if (on) next.delete(p.employeeId);
      else next.add(p.employeeId);
    }
    return next;
  });

  const thisMonth = monthDates(keyOf(new Date()).slice(0, 7));
  const lastMonthDay = new Date();
  lastMonthDay.setDate(1);
  lastMonthDay.setMonth(lastMonthDay.getMonth() - 1);
  const lastMonth = monthDates(keyOf(lastMonthDay).slice(0, 7));
  const isRange = (r) => r.from === dates.from && r.to === dates.to;

  const ready = !datesProblem && !loading && chosen.length > 0;
  async function download(format) {
    if (!ready) return;
    const body = { from: dates.from, to: dates.to, location: where, format };
    if (chosen.length < people.length) body.employeeIds = chosen.map((p) => p.employeeId);
    const name = fileName(dates.from, dates.to, where, format);
    setBusy(format);
    const toastId = toast.loading(`Preparing the ${format === 'pdf' ? 'PDF' : 'Excel file'}…`);
    try {
      const blob = await api('/attendance/reports/attendance', { method: 'POST', body: JSON.stringify(body), toast: false });
      saveBlob(blob, name);
      toast.success(`${name} downloaded`, { id: toastId });
    } catch (err) {
      toast.error(err.message || 'Could not make the file', { id: toastId });
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="att-report-card arc" aria-label="Attendance report">
      <div className="att-report-head">
        <span className="att-report-icon"><Icon name="CalendarRange" size={18} /></span>
        <div>
          <h3>Attendance report</h3>
          <p>Choose factory, office or both, the dates, and the people (everyone is ticked; untick anyone to leave them out). One row per person with every day (P, A, L, H, WO…) and the totals: present, half days, absent, leave, holidays, late, left early, out time missing, LOP days and hours worked. The Excel file also has a sheet with each day's in and out time and where each phone punch was made.</p>
        </div>
      </div>

      <div className="arc-row">
        <span className="arc-label">Who</span>
        <div className="att-seg arc-who" role="radiogroup" aria-label="Factory, office or both">
          {WHO.map(([value, words, icon]) => (
            <button key={value} type="button" role="radio" aria-checked={where === value} className={where === value ? 'active' : ''} onClick={() => setWhere(value)}>
              <Icon name={icon} size={14} /> {words}
            </button>
          ))}
        </div>
      </div>

      <div className="arc-row">
        <span className="arc-label">Dates</span>
        <div className="arc-dates">
          <label>From <input type="date" value={dates.from} max={dates.to || undefined} onChange={(e) => setDates((d) => ({ ...d, from: e.target.value }))} aria-label="From date" /></label>
          <label>To <input type="date" value={dates.to} min={dates.from || undefined} onChange={(e) => setDates((d) => ({ ...d, to: e.target.value }))} aria-label="To date" /></label>
          <button type="button" className={`arc-chip${isRange(thisMonth) ? ' active' : ''}`} onClick={() => setDates(thisMonth)}>This month</button>
          <button type="button" className={`arc-chip${isRange(lastMonth) ? ' active' : ''}`} onClick={() => setDates(lastMonth)}>Last month</button>
          {!datesProblem && <span className="arc-days">{datesLabel(dates.from, dates.to)} · {days} {days === 1 ? 'day' : 'days'}</span>}
        </div>
      </div>
      {datesProblem && <div className="att-alert"><Icon name="TriangleAlert" size={16} /><div>{datesProblem}</div></div>}

      <div className="arc-row arc-people-row">
        <span className="arc-label">People</span>
        <div className="arc-people-box">
          <div className="arc-people-tools">
            <ListSearch value={query} onChange={setQuery} total={people.length} shown={shown.length} />
            <span className="arc-count" aria-live="polite"><b>{chosen.length}</b> of {people.length} ticked</span>
            {searching ? (
              <>
                <button type="button" className="arc-link" onClick={() => tick(shown, true)} disabled={!shown.length}>Tick these {shown.length}</button>
                <button type="button" className="arc-link" onClick={() => tick(shown, false)} disabled={!shown.length}>Untick these {shown.length}</button>
              </>
            ) : (
              <>
                <button type="button" className="arc-link" onClick={() => tick(people, true)} disabled={!people.length || chosen.length === people.length}>Tick everyone</button>
                <button type="button" className="arc-link" onClick={() => tick(people, false)} disabled={!chosen.length}>Untick everyone</button>
              </>
            )}
          </div>
          {error ? <div className="att-alert"><Icon name="TriangleAlert" size={16} /><div>{error.message}</div></div>
            : loading && !people.length ? <div className="att-skeleton" style={{ minHeight: 120 }} />
              : !people.length ? <p className="list-search-none">Nobody at the {WHO_WORDS[where]} in these dates.</p>
                : !shown.length ? <p className="list-search-none">No one matches “{query}”.</p>
                  : (
                    <div className="arc-people" role="group" aria-label="People in the report">
                      {shown.map((p) => {
                        const on = !unticked.has(p.employeeId);
                        return (
                          <label key={p.employeeId} className={`arc-person${on ? ' is-on' : ''}`}>
                            <input type="checkbox" checked={on} onChange={() => toggle(p.employeeId)} />
                            <span className="arc-person-text">
                              <b>{p.name}</b>
                              <small>{[p.employeeCode, p.department, p.workLocation === 'BOTH' ? 'office and factory' : ''].filter(Boolean).join(' · ')}</small>
                            </span>
                            {p.left && <em className="arc-left">Left</em>}
                          </label>
                        );
                      })}
                    </div>
                  )}
        </div>
      </div>

      <div className="att-report-actions arc-actions">
        <button type="button" className="att-btn" onClick={() => download('xlsx')} disabled={!ready || Boolean(busy)}>
          <Icon name={busy === 'xlsx' ? 'Loader2' : 'FileSpreadsheet'} size={16} className={busy === 'xlsx' ? 'spin' : ''} /> Download Excel
        </button>
        <button type="button" className="att-btn secondary" onClick={() => download('pdf')} disabled={!ready || Boolean(busy)}>
          <Icon name={busy === 'pdf' ? 'Loader2' : 'FileText'} size={16} className={busy === 'pdf' ? 'spin' : ''} /> Download PDF
        </button>
        <span className="arc-summary">
          {datesProblem ? 'Fix the dates first.'
            : !chosen.length && people.length ? 'Tick at least one person.'
              : people.length ? `${chosen.length === people.length ? `Everyone at the ${WHO_WORDS[where]}` : `${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}`} · ${datesLabel(dates.from, dates.to)}`
                : ''}
        </span>
      </div>
    </section>
  );
}
