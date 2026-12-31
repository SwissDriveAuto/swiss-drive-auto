/**
 * The engine's small UI buttons (AGENTS.md "User interface"): the × that
 * closes a panel at the right of its title row, and icon buttons for the
 * actions on the right of a row. The icons are inline SVG drawn for the
 * engine (no icon set, no extra licence); each button has a tooltip and the
 * same text as its accessible name.
 */

/** The engine's icons: 24 × 24 line drawings in the current colour. */
export const ICONS = {
  start: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
  route: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 18h5a3.5 3.5 0 0 0 0-7h-2a3.5 3.5 0 0 1 0-7h5"/>',
  teleport: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
  edit: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/><path d="M14 7l3 3"/>',
  duplicate: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  copy: '<rect x="5" y="5" width="14" height="15.5" rx="2"/><path d="M9 3.5h6V7H9z"/><path d="M9 12h6M9 15.5h4"/>',
  done: '<path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="2.6"/>',
  delete: '<path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/><path d="M10 11v5M14 11v5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  publish: '<path d="M12 16V4.5M7 9l5-5 5 5"/><path d="M5 15v4.5h14V15"/>',
  unpublish: '<path d="M12 4.5V16M7 11.5l5 5 5-5"/><path d="M5 15v4.5h14V15"/>',
  restore: '<path d="M8.5 5 4.5 9l4 4"/><path d="M4.5 9H14a5 5 0 0 1 0 10h-4"/>',
  resetSize: '<path d="M4.5 9V4.5H9M19.5 15v4.5H15M4.5 4.5l5.5 5.5M19.5 19.5L14 14"/><path d="M15 4.5h4.5V9M9 19.5H4.5V15" opacity="0.6"/>',
  turnLeft: '<path d="M19 19.5A12 12 0 0 0 7.5 7.5"/><path d="M11.5 3.5l-4 4 4 4"/>',
  turnRight: '<path d="M5 19.5A12 12 0 0 1 16.5 7.5"/><path d="M12.5 3.5l4 4-4 4"/>',
  turnAround: '<path d="M6.5 19.5V10a5.5 5.5 0 0 1 11 0v8.5"/><path d="M13.7 15l3.8 3.8 3.8-3.8"/>',
  clear: '<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>',
  board: '<path d="M3 20h18"/><path d="M9 20V8.5h6V20"/><path d="M4.5 20v-7h4.5M15 15h4.5v5"/><path d="M12 3.2l.8 1.6 1.7.2-1.3 1.2.3 1.7-1.5-.8-1.5.8.3-1.7-1.3-1.2 1.7-.2z" fill="currentColor" stroke="none"/>',
  group: '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3 2.6"/><rect x="7" y="7" width="5" height="5"/><circle cx="15" cy="15" r="2.6"/>',
  inLine: '<path d="M3 12h18" stroke-dasharray="2.5 2.5"/><rect x="3.5" y="9" width="4" height="6" fill="currentColor"/><rect x="10" y="6.5" width="4" height="11" fill="currentColor"/><rect x="16.5" y="9" width="4" height="6" fill="currentColor"/>',
  evenly: '<path d="M4 4v16M12 4v16M20 4v16"/><path d="M6 12h4M14 12h4"/>',
  ungroup: '<rect x="3.5" y="3.5" width="7" height="7"/><circle cx="17" cy="17" r="3.5"/><path d="M13 11l5.5-5.5M14.5 5.5h4v4M11 13l-5.5 5.5M9.5 18.5h-4v-4"/>',
  keep: '<path d="M6.5 4h11v16L12 15.8 6.5 20z"/>',
  merge: '<path d="M4.5 5.5l6.5 6.5M4.5 18.5l6.5-6.5h8.5"/><path d="M16 8.5l3.5 3.5-3.5 3.5"/>',
  centre: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5"/>',
  crossing: '<path d="M4 6v12M9.3 6v12M14.7 6v12M20 6v12" stroke-width="2.8" stroke-linecap="butt"/>',
  hide: '<path d="M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4.5 19.5l15-15"/>',
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  restart: '<path d="M19.5 12a7.5 7.5 0 1 1-2.6-5.7"/><path d="M19.5 3v4.5H15"/>',
  map: '<path d="M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/>',
  walk: '<circle cx="13" cy="4" r="1.8" fill="currentColor"/><path d="M12.5 8l-1 6 3.5 3 1 4.5M11.5 14l-1.5 4-3 3.5M12.5 8L9 9.5 7.5 13M12.5 8l2 3.5 3 1"/>',
  car: '<path d="M4 16.5v-4l2-5.5h12l2 5.5v4z"/><path d="M4 12.5h16M6 16.5v2.5M18 16.5v2.5"/><path d="M7 14.5h1.5M15.5 14.5H17"/>',
  bike: '<circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="M5.5 16l4-5h5.5l3.5 5M15 11l-1.5-4.5H17M8 9h4"/>',
  exit: '<path d="M13 4.5H5.5v15H13"/><path d="M10 12h10.5M16.5 8l4 4-4 4"/>',
  open: '<path d="M4 18.5V6h5l2 2.5h8v3"/><path d="M4 18.5l3-7h14l-3 7z"/>',
  road: '<path d="M8 4.5L4.5 19.5M16 4.5l3.5 15"/><path d="M12 5v2.5M12 11v2.5M12 17v2.5"/>',
  gas: '<path d="M6 12.5l6-6 6 6M6 18.5l6-6 6 6"/>',
  brake: '<path d="M6 5.5l6 6 6-6M6 11.5l6 6 6-6"/>',
  handbrake: '<circle cx="12" cy="12" r="7"/><path d="M10.2 15.5v-7h2.3a2 2 0 0 1 0 4.2h-2.3"/><path d="M3 6.5a10.5 10.5 0 0 0 0 11M21 6.5a10.5 10.5 0 0 1 0 11"/>',
  history: '<path d="M4.5 12a7.5 7.5 0 1 1 2.6 5.7"/><path d="M2 9.5l2.5 3 3-2.5"/><path d="M12 8v4.5l3 1.8"/>',
  splitScreen: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M12 5v14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.6"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8" stroke-width="2.4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="1.1" fill="currentColor" stroke="none"/>',
  flag: '<path d="M5.5 21V4M5.5 4.5h13l-3 4.25 3 4.25h-13"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="3"/>',
  person: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20c.6-4 3.6-6 7.5-6s6.9 2 7.5 6"/>',
  shield: '<path d="M12 3.5l7 2.5v5.5c0 4.2-2.8 7.3-7 9-4.2-1.7-7-4.8-7-9V6z"/><path d="M9 11.8l2.2 2.2 3.8-4"/>',
  picture: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="8.5" cy="9.8" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3.5-4 4.5 4.5"/>',
  building: '<path d="M3.5 20h17M5.5 20V9.5L12 4.5l6.5 5V20"/><path d="M10 20v-5.5h4V20"/>',
} as const;

export type IconName = keyof typeof ICONS;

/** The markup of a line drawing on 24 × 24 in the current colour, the look of all icons. */
export const lineDrawing = (body: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

/** An SVG element for an icon: a name of the engine's set, or an `<svg>` string of the host's own. */
export function iconSvg(icon: IconName | string): SVGSVGElement | undefined {
  const known = (ICONS as Record<string, string>)[icon];
  const markup = known ? lineDrawing(known) : icon.trim();
  if (!markup.startsWith('<svg')) return undefined;
  const t = document.createElement('template');
  t.innerHTML = markup;
  const svg = t.content.firstElementChild;
  if (!(svg instanceof SVGSVGElement)) return undefined;
  // the markup is the engine's or the host's own, not the player's: still, nothing in it may run
  // no scripts, no styles (an inline <style> applies to the whole page), no links out of the drawing
  svg.querySelectorAll('script, style, foreignObject').forEach((n) => n.remove());
  for (const n of [svg, ...svg.querySelectorAll('*')])
    for (const a of [...n.attributes]) if (/^on/i.test(a.name) || /javascript:/i.test(a.value) || (/(^|:)href$/i.test(a.name) && !a.value.startsWith('#'))) n.removeAttribute(a.name);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  return svg;
}

/** A small icon button; `title` is its tooltip and accessible name. Without a usable icon it shows `title` as text. */
export function iconButton(icon: IconName | string, title: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.title = title;
  b.disabled = disabled;
  b.setAttribute('aria-label', title);
  const svg = iconSvg(icon);
  if (svg) {
    b.className = 'icon-button';
    b.append(svg);
  } else b.textContent = title;
  b.addEventListener('click', onClick);
  return b;
}

/** A small icon that says something about the text beside it (no button); `title` is its tooltip and accessible name ('' beside its own words). */
export function iconMark(icon: IconName, title: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'icon-mark';
  span.append(iconSvg(icon)!);
  if (title) {
    span.title = title;
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', title);
  }
  return span;
}

/** The × that closes a panel or box, at the right of its title row; `title` is its tooltip and accessible name. */
export function closeButton(title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = '×';
  b.title = title;
  b.className = 'panel-close';
  b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}

/** A panel's title row: the title on the left, the × (when it can be closed) on the right. */
export function titleRow(title: string | Node, close?: HTMLButtonElement, className = 'panel-title'): HTMLElement {
  const row = document.createElement('div');
  row.className = className;
  const head = typeof title === 'string' ? Object.assign(document.createElement('strong'), { textContent: title }) : title;
  row.append(head, ...(close ? [close] : []));
  return row;
}
