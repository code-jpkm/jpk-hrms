/**
 * Finding people in long lists (payslips, loans, requests, pickers).
 *
 * Every typed word must match the person: name, employee code, department,
 * designation, workplace or e-mail, in any order, without caring about case.
 * A number matches the digits of the code, so "77" finds FAC0077.
 * Works on employee objects ({ firstName, lastName, employeeCode, … }) and on
 * objects that carry a name ({ name, employeeCode }).
 */

export function personName(p) {
  if (!p) return '';
  const full = [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ').trim();
  return (full || p.name || p.fullName || '').replace(/\s+/g, ' ').trim();
}

/** "Punit Agarwal · OFC001" */
export function personLabel(p) {
  const name = personName(p);
  return [name || p?.employeeCode || '', name && p?.employeeCode ? p.employeeCode : ''].filter(Boolean).join(' · ');
}

export function queryWords(query) {
  return String(query || '').toLowerCase().replace(/[·,;|]/g, ' ').split(/\s+/).filter(Boolean);
}

function haystack(p) {
  return [personName(p), p?.employeeCode, p?.department, p?.designation, p?.workLocation, p?.email, p?.officialEmail]
    .filter(Boolean).join(' ').toLowerCase();
}

const digitsOf = (text) => String(text || '').replace(/\D/g, '').replace(/^0+/, '');

export function matchesPerson(p, query) {
  const words = queryWords(query);
  if (!words.length) return true;
  if (!p) return false;
  const hay = haystack(p);
  const codeDigits = digitsOf(p.employeeCode);
  return words.every((w) => hay.includes(w) || (/^\d+$/.test(w) && codeDigits !== '' && codeDigits === w.replace(/^0+/, '')));
}

/** Keeps the list's own order; `get` finds the person in each item. */
export function filterPeople(list, query, get = (x) => x) {
  if (!queryWords(query).length) return list || [];
  return (list || []).filter((item) => matchesPerson(get(item), query));
}

/** Best matches first: exact code, code start, name start, a name word start, the rest. */
export function searchPeople(list, query, get = (x) => x) {
  const words = queryWords(query);
  if (!words.length) return list || [];
  const first = words[0];
  const ranked = [];
  (list || []).forEach((item, index) => {
    const p = get(item);
    if (!matchesPerson(p, query)) return;
    const name = personName(p).toLowerCase();
    const code = String(p?.employeeCode || '').toLowerCase();
    let score = 4;
    if (code === first || digitsOf(code) === first.replace(/^0+/, '')) score = 0;
    else if (code.startsWith(first)) score = 1;
    else if (name.startsWith(first)) score = 2;
    else if (name.split(' ').some((part) => part.startsWith(first))) score = 3;
    ranked.push({ item, score, index });
  });
  return ranked.sort((a, b) => a.score - b.score || a.index - b.index).map((r) => r.item);
}
