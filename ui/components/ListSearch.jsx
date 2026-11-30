import React from 'react';
import Icon from './Icon.jsx';
import '../styles/pickers.css';

/**
 * "Find a person" box above a long list: type a name, code or department;
 * Esc or × clears it. Shows how many of the list are shown.
 */
export default function ListSearch({
  value = '',
  onChange,
  total = 0,
  shown = 0,
  placeholder = 'Find a person: name or code',
  label = 'Find a person',
  noun = 'people',
  className = '',
  inputRef,
}) {
  const searching = String(value).trim() !== '';
  return (
    <div className={`list-search${searching ? ' is-searching' : ''}${className ? ` ${className}` : ''}`} role="search">
      <Icon name="Search" size={16} />
      <input
        ref={inputRef}
        className="ls ls-input"
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.preventDefault(); e.stopPropagation(); onChange?.(''); } }}
      />
      {searching && (
        <button type="button" className="list-search-clear" aria-label="Clear the search" onClick={() => onChange?.('')}>
          <Icon name="X" size={14} />
        </button>
      )}
      <small className="list-search-count" aria-live="polite">{searching ? `${shown} of ${total}` : `${total} ${noun}`}</small>
    </div>
  );
}
