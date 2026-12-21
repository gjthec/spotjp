// Textos do app ficam em português dentro de T('…'). {0}, {1}… são as partes que mudam.
const fill = (s, a) => (a.length ? s.replace(/\{(\d+)\}/g, (m, i) => (a[i] != null ? String(a[i]) : m)) : s);
export function t(s, ...a) { return fill(s, a); }
export function tr(msg) { return msg; }
