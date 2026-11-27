import { LIMITS, uid, UNGROUPED_ID, UNGROUPED_NAME } from '@shared';
import type { NavData, NavGroup, NavItem } from '@shared';

/** 缺少分组信息的旧数据按原站点顺序展示，不在读取时写回。 */
export function groupList(nav: NavData): NavGroup[] {
  const groups = [...(nav.groups ?? [])];
  const ids = new Set(groups.map(group => group.id));
  if (!ids.has(UNGROUPED_ID) && nav.items.some(item => !item.groupId || !ids.has(item.groupId))) {
    groups.unshift({ id: UNGROUPED_ID, name: UNGROUPED_NAME });
  }
  return groups;
}

export function siteGroup(nav: NavData, item: NavItem): string {
  return item.groupId && nav.groups?.some(group => group.id === item.groupId)
    ? item.groupId : UNGROUPED_ID;
}

function freshGroupId(groups: NavGroup[]): string {
  const used = new Set(groups.map(group => group.id));
  let id = uid('group');
  while (used.has(id)) id = uid('group');
  return id;
}

export function addGroup(nav: NavData, name: string): NavData {
  name = name.trim();
  const groups = groupList(nav);
  if (!name || name.length > LIMITS.nameLength || groups.some(group => group.name === name)) return nav;
  const id = name === UNGROUPED_NAME ? UNGROUPED_ID : freshGroupId(groups);
  return { ...nav, groups: [...groups, { id, name }] };
}

export function renameGroup(nav: NavData, id: string, name: string): NavData {
  name = name.trim();
  const groups = groupList(nav);
  if (!groups.some(group => group.id === id) || !name || name.length > LIMITS.nameLength || groups.some(group => group.name === name)) return nav;
  // “未分组”的名称和 ID 在存储格式中成对出现，跨此边界改名时同时迁移成员。
  const nextId = name === UNGROUPED_NAME ? UNGROUPED_ID : id === UNGROUPED_ID ? freshGroupId(groups) : id;
  return {
    ...nav,
    groups: groups.map(group => group.id === id ? { id: nextId, name } : group),
    items: nextId === id ? nav.items : nav.items.map(item => siteGroup(nav, item) === id ? assignGroup(item, nextId) : item),
  };
}

function assignGroup(item: NavItem, id: string): NavItem {
  const next = { ...item };
  if (id === UNGROUPED_ID) delete next.groupId;
  else next.groupId = id;
  return next;
}

export function deleteGroup(nav: NavData, id: string, mode: 'keep' | 'delete'): NavData {
  const groups = groupList(nav);
  if (!groups.some(group => group.id === id)) return nav;
  const remaining = groups.filter(group => group.id !== id);
  if (id === UNGROUPED_ID) {
    const remainingIds = new Set(remaining.map(group => group.id));
    return { ...nav, groups: remaining, items: nav.items.filter(item => item.groupId && remainingIds.has(item.groupId)) };
  }
  if (mode === 'delete') return { ...nav, groups: remaining, items: nav.items.filter(item => item.groupId !== id) };
  if (!nav.items.some(item => item.groupId === id)) return { ...nav, groups: remaining };
  if (!remaining.some(group => group.id === UNGROUPED_ID)) remaining.unshift({ id: UNGROUPED_ID, name: UNGROUPED_NAME });
  return { ...nav, groups: remaining, items: nav.items.map(item => item.groupId === id ? assignGroup(item, UNGROUPED_ID) : item) };
}

/** beforeId 为 null 时移至末尾；过期的拖放目标不触发写入。 */
export function moveGroup(nav: NavData, id: string, beforeId: string | null): NavData {
  const groups = groupList(nav);
  const from = groups.findIndex(group => group.id === id);
  const to = beforeId === null ? groups.length : groups.findIndex(group => group.id === beforeId);
  if (from < 0 || to < 0 || from === to || from + 1 === to) return nav;
  const [group] = groups.splice(from, 1);
  groups.splice(from < to ? to - 1 : to, 0, group);
  return { ...nav, groups };
}

/** 站点在组内的顺序是 items 的子序列；只移动指定站点，不重排其他组。 */
export function moveSite(nav: NavData, id: string, targetGroupId: string, beforeSiteId: string | null): NavData {
  if (!groupList(nav).some(group => group.id === targetGroupId)) return nav;
  const from = nav.items.findIndex(item => item.id === id);
  if (from < 0 || id === beforeSiteId) return nav;
  const to = beforeSiteId === null ? nav.items.length : nav.items.findIndex(item => item.id === beforeSiteId);
  if (to < 0 || (to < nav.items.length && siteGroup(nav, nav.items[to]) !== targetGroupId)) return nav;
  const source = nav.items[from];
  if (siteGroup(nav, source) === targetGroupId && from < to &&
      !nav.items.slice(from + 1, to).some(item => siteGroup(nav, item) === targetGroupId)) return nav;
  const items = [...nav.items];
  items.splice(from, 1);
  items.splice(from < to ? to - 1 : to, 0, assignGroup(source, targetGroupId));
  return { ...nav, items };
}
