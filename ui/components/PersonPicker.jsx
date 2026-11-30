import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { personName, personLabel, searchPeople, queryWords } from '../utils/personSearch.js';
import '../styles/pickers.css';

/** Bold the parts the person typed. */
function Marked({ text, words }) {
  const plain = String(text || '');
  const parts = words.filter((w) => w.length > 0);
  if (!parts.length) return plain;
  const re = new RegExp(`(${parts.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  return plain.split(re).map((piece, i) => (i % 2 ? <mark key={i}>{piece}</mark> : <React.Fragment key={i}>{piece}</React.Fragment>));
}

const defaultDescribe = (p) => [p?.designation, p?.department].filter(Boolean).join(' · ');

/**
 * Employee chooser for long lists, in place of a <select> of 100 names: type a
 * name, code or department; ↑ ↓ to move, Enter to pick, Esc to close.
 * `emptyLabel` adds a first row for "nobody" (value ""), e.g. "Myself".
 */
export default function PersonPicker({
  people = [],
  value = '',
  onChange,
  emptyLabel,
  placeholder = 'Type a name or employee code',
  required = false,
  disabled = false,
  autoFocus = false,
  describe = defaultDescribe,
  note,
  labelledBy,
  ariaLabel,
  id,
  className = '',
}) {
  const ownId = useId();
  const inputId = id || `person-picker-${ownId.replace(/:/g, '')}`;
  const listId = `${inputId}-list`;
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);

  const selected = value ? people.find((p) => String(p?._id) === String(value)) || null : null;
  const words = queryWords(query);
  const hasEmpty = emptyLabel !== undefined && emptyLabel !== null;

  const rows = useMemo(() => {
    const found = searchPeople(people, query);
    const list = found.map((person) => ({ person }));
    return hasEmpty && !queryWords(query).length ? [{ empty: true }, ...list] : list;
  }, [people, query, hasEmpty]);

  useEffect(() => { if (autoFocus) inputRef.current?.focus(); }, [autoFocus]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function openList(startQuery = '') {
    if (disabled) return;
    // Near the bottom of the screen the list opens upwards.
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect && typeof window !== 'undefined') {
      const below = window.innerHeight - rect.bottom;
      setUp(below < 280 && rect.top > below);
    }
    setQuery(startQuery);
    setActive(-1);
    setOpen(true);
  }

  // On opening, highlight the chosen person (or the first row while typing).
  useEffect(() => {
    if (!open || active !== -1) return;
    const at = query ? 0 : rows.findIndex((r) => (r.empty ? !value : String(r.person?._id) === String(value)));
    setActive(at >= 0 ? at : 0);
  }, [open, active, rows, query, value]);

  function close() {
    setOpen(false);
    setQuery('');
  }

  function choose(row) {
    if (!row) return;
    if (row.empty) onChange?.('', null);
    else onChange?.(String(row.person._id), row.person);
    close();
  }

  function onKeyDown(e) {
    const last = rows.length - 1;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!open) openList(query);
        else setActive((i) => Math.min(last, i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (!open) openList(query);
        else setActive((i) => Math.max(0, i - 1));
        break;
      case 'PageDown':
        if (open) { e.preventDefault(); setActive((i) => Math.min(last, i + 8)); }
        break;
      case 'PageUp':
        if (open) { e.preventDefault(); setActive((i) => Math.max(0, i - 8)); }
        break;
      case 'Enter':
        // Enter picks (or opens the list); it never sends the form from here.
        e.preventDefault();
        if (open && rows[active]) choose(rows[active]);
        else if (!open) openList(query);
        break;
      case 'Escape':
        if (open) { e.preventDefault(); e.stopPropagation(); close(); }
        break;
      case 'Tab':
        if (open && query && rows[active]) choose(rows[active]);
        else if (open) close();
        break;
      default:
    }
  }

  const shownText = selected ? personLabel(selected) : (hasEmpty && !value ? emptyLabel : '');
  const total = people.length;

  return (
    <div className={`sp pp${className ? ` ${className}` : ''}`} ref={wrapRef} onBlur={(e) => { if (!wrapRef.current?.contains(e.relatedTarget)) close(); }}>
      <div className={`sp-box${open ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}`} onClick={() => { if (!open) { inputRef.current?.focus(); openList(''); } }}>
        <Icon name="Search" size={15} />
        <input
          ref={inputRef}
          id={inputId}
          className="sp-input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && rows[active] ? `${listId}-${active}` : undefined}
          aria-labelledby={labelledBy}
          aria-label={labelledBy ? undefined : ariaLabel || 'Employee'}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          required={required && !value}
          value={open ? query : shownText}
          placeholder={open && shownText ? shownText : placeholder}
          onFocus={() => { if (!open) openList(''); }}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
          onKeyDown={onKeyDown}
        />
        {!open && selected && describe(selected) && <small className="sp-when">{describe(selected)}</small>}
        <Icon name={open ? 'ChevronUp' : 'ChevronDown'} size={15} />
      </div>
      {open && (
        // preventDefault keeps a surrounding <label> from re-opening the list.
        <div className={`sp-pop${up ? ' is-up' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.preventDefault()}>
          <ul className="sp-list" id={listId} role="listbox" ref={listRef} aria-label="People">
            {!rows.length && <li className="sp-empty">{total ? <>No one matches “{query}”. Try part of the name or the employee code.</> : 'No people to choose from.'}</li>}
            {rows.map((row, i) => {
              const chosen = row.empty ? !value : String(row.person._id) === String(value);
              return (
                <li
                  key={row.empty ? '__none' : row.person._id}
                  id={`${listId}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={chosen}
                  className={`sp-option${i === active ? ' is-active' : ''}${chosen ? ' is-chosen' : ''}${row.empty ? ' pp-none' : ''}`}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); choose(row); }}
                  onMouseMove={() => { if (i !== active) setActive(i); }}
                >
                  {row.empty ? (
                    <div className="sp-option-name"><b>{emptyLabel}</b>{chosen && <Icon name="Check" size={15} />}</div>
                  ) : (
                    <>
                      <div className="sp-option-name">
                        <b><Marked text={personName(row.person) || row.person.employeeCode} words={words} /></b>
                        {row.person.employeeCode && <span className="sp-chip"><Marked text={row.person.employeeCode} words={words} /></span>}
                        {note && note(row.person) && <span className="sp-chip is-warn">{note(row.person)}</span>}
                        {chosen && <Icon name="Check" size={15} />}
                      </div>
                      {describe(row.person) && <small>{describe(row.person)}</small>}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="sp-foot" aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
            <span><kbd>Enter</kbd> pick</span>
            <span><kbd>Esc</kbd> close</span>
            <em>{words.length ? `${rows.length} of ${total}` : `${total} people`}</em>
          </div>
        </div>
      )}
    </div>
  );
}

/** A labelled picker for forms (not inside a <label>, which would re-open the list). */
export function PersonField({ label, hint, className = '', ...props }) {
  const ownId = useId();
  const labelId = `pf-${ownId.replace(/:/g, '')}`;
  return (
    <div className={`field person-field${className ? ` ${className}` : ''}`}>
      <span id={labelId}>{label}</span>
      <PersonPicker labelledBy={labelId} {...props} />
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}
