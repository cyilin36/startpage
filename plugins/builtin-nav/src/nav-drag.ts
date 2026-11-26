export type NavDrop =
  | { kind: 'site'; id: string; groupId: string; beforeId: string | null }
  | { kind: 'group'; id: string; beforeId: string | null };

type Source = { kind: NavDrop['kind']; id: string; node: HTMLElement };
type Landing = { move: NavDrop; node: HTMLElement; mark: 'drop-before' | 'drop-after' | 'drop-inside' };
const GROUP = '.nav-group[data-group-id]';
const SITE = '.site-slot[data-site-id]';

function sourceAt(target: Element, handlesOnly: boolean): Source | null {
  const handle = target.closest('.site-drag,.group-drag');
  if (handlesOnly && !handle) return null;
  if (!handle && target.closest('a,details,summary,input,select,textarea,button:not(.site-card):not(.group-header)')) return null;
  const site = target.closest<HTMLElement>(SITE);
  if (site) return { kind: 'site', id: site.dataset.siteId!, node: site };
  const group = target.closest('.group-header')?.closest<HTMLElement>(GROUP);
  return group && group.dataset.groupId ? { kind: 'group', id: group.dataset.groupId, node: group } : null;
}

function nextSiblingId(node: HTMLElement, selector: string, key: 'siteId' | 'groupId'): string | null {
  for (let el = node.nextElementSibling; el; el = el.nextElementSibling) {
    if (el instanceof HTMLElement && el.matches(selector)) return el.dataset[key] ?? null;
  }
  return null;
}

export function bindNavDrag(root: HTMLElement, enabled: () => boolean, onDrop: (move: NavDrop) => void): () => void {
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const listeners = new AbortController();
  const opts = { signal: listeners.signal };
  let active: Source | null = null;
  let marked: Landing | null = null;
  let pointer: { id: number; startX: number; startY: number; x: number; y: number; moved: boolean } | null = null;
  let frame = 0;
  let suppressClickUntil = 0;
  let undoMousePrep: (() => void) | undefined;
  let mouseBlocked = false;

  function allowed(): boolean { return !!active && root.contains(active.node) && enabled(); }
  function landing(target: EventTarget | null, x: number, y: number): Landing | null {
    if (!active || !allowed() || !(target instanceof Element) || !root.contains(target)) return null;
    if (target.closest('dialog,.action-list,.site-actions,.group-actions')) return null;
    const group = target.closest<HTMLElement>(GROUP);
    if (!group || !root.contains(group)) return null;
    const id = active.id;
    if (active.kind === 'group') {
      if (group === active.node || !group.dataset.groupId) return null;
      const rect = group.getBoundingClientRect();
      const before = y < rect.top + rect.height / 2;
      const beforeId = before ? group.dataset.groupId : nextSiblingId(group, GROUP, 'groupId');
      if (beforeId === id) return null;
      return { node: group, mark: before ? 'drop-before' : 'drop-after', move: { kind: 'group', id, beforeId } };
    }
    const groupId = group.dataset.groupId!;
    const site = target.closest<HTMLElement>(SITE);
    if (site) {
      if (site === active.node) return null;
      const rect = site.getBoundingClientRect();
      const before = x < rect.left + rect.width / 2;
      const beforeId = before ? site.dataset.siteId! : nextSiblingId(site, SITE, 'siteId');
      if (beforeId === id) return null;
      return { node: site, mark: before ? 'drop-before' : 'drop-after', move: { kind: 'site', id, groupId, beforeId } };
    }
    return { node: group, mark: 'drop-inside', move: { kind: 'site', id, groupId, beforeId: null } };
  }
  function highlight(next: Landing | null): void {
    if (next?.node !== marked?.node || next?.mark !== marked?.mark) {
      if (marked) marked.node.classList.remove(marked.mark);
      if (next) next.node.classList.add(next.mark);
    }
    marked = next;
  }
  function reset(): void {
    if (active && (!pointer || pointer.moved)) suppressClickUntil = Date.now() + 500;
    active?.node.classList.remove('is-dragging');
    active = null;
    highlight(null);
    const id = pointer?.id;
    pointer = null;
    if (id !== undefined && root.hasPointerCapture?.(id)) root.releasePointerCapture(id);
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0;
    undoMousePrep?.(); undoMousePrep = undefined;
    mouseBlocked = false;
  }
  function finish(next: Landing | null): void {
    reset();
    if (next) onDrop(next.move);
  }
  function hit(x: number, y: number): Element | null {
    const tree = root.getRootNode() as Document | ShadowRoot;
    return (typeof tree.elementFromPoint === 'function' ? tree : doc).elementFromPoint(x, y);
  }
  function trackTouch(): void {
    frame = 0;
    if (!pointer?.moved || !allowed()) { reset(); return; }
    const { x, y } = pointer;
    const scroll = root.querySelector<HTMLElement>('.nav-scroll');
    if (scroll) {
      const r = scroll.getBoundingClientRect();
      const edge = Math.min(48, r.height / 3);
      if (edge > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const step = Math.max(0, (y - r.bottom + edge) / edge) - Math.max(0, (r.top + edge - y) / edge);
        if (step) scroll.scrollTop += Math.sign(step) * Math.ceil(Math.abs(step) * 14);
      }
    }
    highlight(landing(hit(x, y), x, y));
    frame = view.requestAnimationFrame(trackTouch);
  }

  root.addEventListener('mousedown', e => {
    if (pointer || active) return;
    reset();
    if (!enabled() || e.button !== 0 || !(e.target instanceof Element)) return;
    const src = sourceAt(e.target, false);
    if (!src) { mouseBlocked = true; return; }
    const dragger = src.kind === 'site' ? src.node : e.target.closest<HTMLElement>('.group-header')!;
    const prev = dragger.getAttribute('draggable');
    const img = e.target.closest('img');
    const prevImg = img?.getAttribute('draggable');
    dragger.draggable = true;
    if (img) img.draggable = false;
    undoMousePrep = () => {
      if (prev === null) dragger.removeAttribute('draggable'); else dragger.setAttribute('draggable', prev);
      if (img) { if (prevImg == null) img.removeAttribute('draggable'); else img.setAttribute('draggable', prevImg); }
    };
  }, opts);
  doc.addEventListener('mouseup', () => { if (!active) reset(); }, opts);
  root.addEventListener('dragstart', e => {
    const target = e.target;
    if (!(target instanceof Element) || !target.closest(`${SITE},.group-header`)) return;
    const src = sourceAt(target, false);
    if (!enabled() || !src || mouseBlocked || pointer) { e.preventDefault(); return; }
    active = src;
    active.node.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-nav-move', src.kind);
    }
  }, opts);
  root.addEventListener('dragover', e => {
    if (!active || pointer) return;
    if (!allowed()) { reset(); return; }
    const next = landing(e.target, e.clientX, e.clientY);
    highlight(next);
    if (next) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; }
  }, opts);
  root.addEventListener('dragleave', e => {
    if (!pointer && (!(e.relatedTarget instanceof Node) || !root.contains(e.relatedTarget))) highlight(null);
  }, opts);
  root.addEventListener('drop', e => {
    if (!active || pointer) return;
    e.preventDefault();
    finish(landing(e.target, e.clientX, e.clientY));
  }, opts);
  doc.addEventListener('dragend', () => { if (active && !pointer) reset(); }, opts);

  root.addEventListener('pointerdown', e => {
    if (active || !e.isPrimary || e.button !== 0) return;
    suppressClickUntil = 0;
    if (e.pointerType === 'mouse' || !enabled() || !(e.target instanceof Element)) return;
    const src = sourceAt(e.target, true);
    if (!src) return;
    active = src;
    pointer = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false };
    root.setPointerCapture(e.pointerId);
  }, opts);
  root.addEventListener('pointermove', e => {
    if (!pointer || e.pointerId !== pointer.id) return;
    if (!allowed()) { reset(); return; }
    pointer.x = e.clientX; pointer.y = e.clientY;
    if (!pointer.moved && Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) >= 5) {
      pointer.moved = true;
      active!.node.classList.add('is-dragging');
      trackTouch();
    }
    if (pointer?.moved) e.preventDefault();
  }, opts);
  root.addEventListener('pointerup', e => {
    if (!pointer || e.pointerId !== pointer.id) return;
    const moved = pointer.moved;
    if (moved) e.preventDefault();
    finish(moved ? landing(hit(e.clientX, e.clientY), e.clientX, e.clientY) : null);
  }, opts);
  const cancelPointer = (e: PointerEvent) => { if (pointer?.id === e.pointerId) reset(); };
  root.addEventListener('pointercancel', cancelPointer, opts);
  root.addEventListener('lostpointercapture', cancelPointer, opts);
  doc.addEventListener('keydown', e => { if (active && e.key === 'Escape') reset(); }, opts);
  view.addEventListener('blur', reset, opts);
  root.addEventListener('click', e => {
    if (Date.now() < suppressClickUntil && e.detail !== 0) {
      suppressClickUntil = 0; e.preventDefault(); e.stopImmediatePropagation();
    }
  }, { ...opts, capture: true });
  return () => { listeners.abort(); reset(); };
}
