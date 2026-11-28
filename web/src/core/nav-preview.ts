import { LIMITS, UNGROUPED_ID, normalizeCardColor, siteFallbackText, type ServerState } from '@shared';
import { groupList } from '../../../plugins/builtin-nav/src/groups';
import { normalizeViewConfig, viewCssVars, type ViewConfig } from '../../../plugins/builtin-nav/src/model';
import { NAV_STYLES } from '../../../plugins/builtin-nav/src/nav-style';

const KEY = 'startpage.nav-preview.v1';
const MAX_GROUPS = 48;
const MAX_CARDS = 160;
const MAX_LENGTH = 160 * 1024;
const noop = () => {};

type Appearance = Pick<ViewConfig, 'showNames' | 'columns' | 'iconSize' | 'groupTitleColor' | 'cardBackground' | 'siteTextColor'>;
interface Card { name: string; origin: string; color?: string }
interface Group { name: string; cards: Card[] }
interface Preview { scope: string; view: Appearance; groups: Group[] }

function appearance(raw: unknown): Appearance {
  const { showNames, columns, iconSize, groupTitleColor, cardBackground, siteTextColor } = normalizeViewConfig(raw);
  return { showNames, columns, iconSize, groupTitleColor, cardBackground, siteTextColor };
}

function displayOrigin(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > LIMITS.urlLength) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : '';
  } catch { return ''; }
}

function validScope(scope: unknown): scope is string {
  return typeof scope === 'string' && !!scope.trim() && scope.length <= 256;
}

function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= LIMITS.nameLength;
}

export function clearNavPreview(storage: Storage | null): void {
  try { storage?.removeItem(KEY); } catch { /* Storage may be unavailable. */ }
}

/** Store only the built-in navigation's display fields; never persist targets or icon payloads. */
export function saveNavPreview(storage: Storage | null, scope: string, state: ServerState): void {
  if (!storage) return;
  try {
    const enabled = state.plugins.some(p => p.id === 'builtin-nav' && p.source === 'builtin' && p.entry === '/plugins/builtin-nav.js' && p.enabled === true);
    if (!validScope(scope) || !enabled) return clearNavPreview(storage);
    const settings = state.settings.pluginSettings['builtin-nav'];
    const view = appearance(settings?.enabled ? settings.data.view : undefined);
    const groups: Group[] = [];
    const byId = new Map<string, Group>();
    const list = groupList(state.nav);
    const allIds = new Set(list.map(group => group.id));
    for (const { id, name } of list.slice(0, MAX_GROUPS)) {
      if (!validName(name)) return clearNavPreview(storage);
      const group: Group = { name, cards: [] };
      groups.push(group);
      byId.set(id, group);
    }
    let count = 0;
    for (const item of state.nav.items) {
      const id = item.groupId && allIds.has(item.groupId) ? item.groupId : UNGROUPED_ID;
      const group = byId.get(id);
      if (!group) continue;
      if (!validName(item.name)) return clearNavPreview(storage);
      group.cards.push({ name: item.name, origin: displayOrigin(item.urls.default), color: normalizeCardColor(item.cardColor) });
      if (++count === MAX_CARDS) break;
    }
    const encoded = JSON.stringify({ scope, view, groups } satisfies Preview);
    if (!groups.length || encoded.length > MAX_LENGTH) return clearNavPreview(storage);
    storage.setItem(KEY, encoded);
  } catch { clearNavPreview(storage); }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decode(raw: string, scope: string): Preview | null {
  if (raw.length > MAX_LENGTH) return null;
  const data: unknown = JSON.parse(raw);
  if (!record(data) || data.scope !== scope || !record(data.view) || !Array.isArray(data.groups)
    || !data.groups.length || data.groups.length > MAX_GROUPS) return null;
  const groups: Group[] = [];
  let count = 0;
  for (const g of data.groups) {
    if (!record(g) || !validName(g.name) || !Array.isArray(g.cards) || (count += g.cards.length) > MAX_CARDS) return null;
    const cards: Card[] = [];
    for (const c of g.cards) {
      if (!record(c) || !validName(c.name) || typeof c.origin !== 'string' || c.origin !== displayOrigin(c.origin)
        || (c.color !== undefined && !normalizeCardColor(c.color))) return null;
      cards.push({ name: c.name, origin: c.origin, color: normalizeCardColor(c.color) });
    }
    groups.push({ name: g.name, cards });
  }
  return { scope, groups, view: appearance(data.view) };
}

/** Render a noninteractive sibling of the plugin layers. Navigation remains owned by the live plugin. */
export function showNavPreview(root: HTMLElement, storage: Storage | null, scope: string): () => void {
  if (!storage || !validScope(scope)) return noop;
  let preview: Preview | null;
  try {
    const raw = storage.getItem(KEY);
    preview = raw ? decode(raw, scope) : null;
  } catch { return noop; }
  if (!preview) return noop;

  const doc = root.ownerDocument;
  function element(tag: string, cls: string, parent: ParentNode, text?: string): HTMLElement {
    const el = doc.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  const host = doc.createElement('div');
  host.dataset.navPreview = '';
  host.setAttribute('inert', '');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = `${NAV_STYLES}\n*, *::before, *::after { box-sizing:border-box; pointer-events:none !important; } .nav-scroll { overflow:hidden; }`;
  shadow.appendChild(style);
  const view = normalizeViewConfig(preview.view);
  const nav = element('div', view.showNames ? 'nav' : 'nav hide-names', shadow);
  for (const [key, value] of Object.entries(viewCssVars(view))) nav.style.setProperty(key, value);
  const scroll = element('div', 'nav-scroll', nav);
  const groups = element('div', 'nav-groups', element('div', 'nav-main', scroll));
  for (const group of preview.groups) {
    const section = element('section', 'nav-group', groups);
    element('h2', 'group-title', element('div', 'group-header', section), group.name);
    const grid = element('div', 'nav-grid', section);
    grid.dataset.cols = String(view.columns);
    for (const card of group.cards) {
      const tile = element('div', 'site-card', grid);
      if (card.color) tile.style.setProperty('--card-color', card.color);
      element('span', 'site-icon-text', element('span', 'site-icon', tile), siteFallbackText(card.name));
      const copy = element('span', 'site-copy', tile);
      element('span', 'site-name', copy, card.name);
      element('span', 'site-url', copy, card.origin || '未设置默认地址');
    }
  }
  root.appendChild(host);
  return () => host.remove();
}
