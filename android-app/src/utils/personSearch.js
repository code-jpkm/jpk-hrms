/**
 * Finding people in lists, with the same rules as the website: every typed
 * word must match the person's name, employee code, department or designation,
 * in any order, without caring about case. A number matches the digits of the
 * code, so "77" finds FAC0077.
 */

export function personName(p) {
  if (!p) return '';
  const full = [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ').trim();
  return (full || p.name || '').replace(/\s+/g, ' ').trim();
}

export function queryWords(query) {
  return String(query || '').toLowerCase().replace(/[·,;|]/g, ' ').split(/\s+/).filter(Boolean);
}

const digitsOf = (text) => String(text || '').replace(/\D/g, '').replace(/^0+/, '');

export function matchesPerson(p, query) {
  const words = queryWords(query);
  if (!words.length) return true;
  if (!p) return false;
  const hay = [personName(p), p.employeeCode, p.department, p.designation, p.workLocation].filter(Boolean).join(' ').toLowerCase();
  const codeDigits = digitsOf(p.employeeCode);
  return words.every((w) => hay.includes(w) || (/^\d+$/.test(w) && codeDigits !== '' && codeDigits === w.replace(/^0+/, '')));
}

/** Keeps the list's own order; `get` finds the person in each item. */
export function filterPeople(list, query, get = (x) => x) {
  if (!queryWords(query).length) return list || [];
  return (list || []).filter((item) => matchesPerson(get(item), query));
}
