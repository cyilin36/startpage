/**
 * 冲突面板：展示区域标识冲突与 `data.nav` 权限挂载归属。
 *
 * 冲突仅作提示，不阻止插件运行；系统层本身不声明任何插件标识或权限。
 */
import type { HostState, PluginRuntimeView } from '@shared';
import type { Panel, UiContext } from '../context';
import { el } from '../dom';

function pluginName(plugins: readonly PluginRuntimeView[], id: string): string {
  return plugins.find((plugin) => plugin.id === id)?.name || id;
}

export function createConflictsPanel(ctx: UiContext): Panel {
  const element = el('div', 'sp-panel sp-conflicts');

  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '标识冲突与权限'),
    el(
      'p',
      'sp-panel-desc',
      '启用中的多个插件声明同一区域标识时在此提示；`data.nav` 与 `style.settings` 属于权限挂载，按最后加载者独占写权。',
    ),
  );
  head.append(headText);

  const body = el('div', 'sp-conflicts-body');
  element.append(head, body);

  function refresh(state: HostState): void {
    body.replaceChildren();
    const { conflicts, navMounters, navWriteLockHolder } = state.conflicts;
    const { settingsStyleMounters, settingsStyleWriteLockHolder } = state.conflicts;

    if (conflicts.length === 0) {
      const empty = el('div', 'sp-empty', '未检测到标识冲突。');
      empty.dataset.role = 'conflicts-empty';
      body.appendChild(empty);
    } else {
      const list = el('div', 'sp-conflict-list');
      list.setAttribute('role', 'list');
      for (const conflict of conflicts) {
        const card = el('div', 'sp-conflict');
        card.dataset.identifier = conflict.identifier;
        card.setAttribute('role', 'listitem');

        const cardHead = el('div', 'sp-conflict-head');
        const identifier = el('code', 'sp-chip sp-chip-strong', conflict.identifier);
        identifier.title = `标识：${conflict.identifier}`;
        cardHead.appendChild(identifier);
        if (conflict.isBase) {
          const base = el('span', 'sp-badge sp-badge-warn', '基础标识');
          base.title = '基础标识由核心固定定义，不可重定义';
          cardHead.appendChild(base);
        }
        cardHead.appendChild(el('span', 'sp-muted', `涉及 ${conflict.pluginIds.length} 个插件`));
        card.appendChild(cardHead);

        const members = el('div', 'sp-conflict-members');
        for (const pluginId of conflict.pluginIds) {
          const chip = el('span', 'sp-chip sp-chip-strong', pluginName(state.plugins, pluginId));
          chip.title = pluginId;
          chip.dataset.pluginId = pluginId;
          members.appendChild(chip);
        }
        card.appendChild(members);
        list.appendChild(card);
      }
      body.appendChild(list);
    }

    const permissionSection = el('section', 'sp-section');
    permissionSection.dataset.role = 'nav-write-lock';
    permissionSection.appendChild(el('h4', 'sp-section-title', 'data.nav 权限挂载'));
    permissionSection.appendChild(
      el(
        'p',
        'sp-section-desc',
        'data.nav 是导航数据读写权限，挂载后可读取，写入权由最后加载的挂载者独占。',
      ),
    );

    if (navMounters.length === 0) {
      permissionSection.appendChild(
        el('p', 'sp-nav-owner sp-muted', '当前没有启用插件挂载 data.nav。'),
      );
    } else {
      const holder = el('p', 'sp-nav-owner');
      holder.append(
        document.createTextNode('当前写权持有者：'),
        el('strong', undefined, pluginName(state.plugins, navWriteLockHolder ?? '')),
        document.createTextNode(`（${navWriteLockHolder ?? ''}）`),
      );
      permissionSection.appendChild(holder);

      const mounters = el('p', 'sp-nav-claimants');
      mounters.textContent = `已挂载 data.nav 的启用插件（按顺序）：${navMounters
        .map((id) => pluginName(state.plugins, id))
        .join('、')}。排序最靠后者持有写权。`;
      permissionSection.appendChild(mounters);
    }

    body.appendChild(permissionSection);

    const styleSection = el('section', 'sp-section');
    styleSection.dataset.role = 'settings-style-write-lock';
    styleSection.appendChild(el('h4', 'sp-section-title', 'style.settings 权限挂载'));
    styleSection.appendChild(
      el(
        'p',
        'sp-section-desc',
        'style.settings 允许插件覆盖设置页样式令牌，写入权由最后加载的挂载者独占，仅影响外观。',
      ),
    );

    if (settingsStyleMounters.length === 0) {
      styleSection.appendChild(
        el('p', 'sp-nav-owner sp-muted', '当前没有启用插件挂载 style.settings。'),
      );
    } else {
      const styleHolder = el('p', 'sp-nav-owner');
      styleHolder.append(
        document.createTextNode('当前写权持有者：'),
        el(
          'strong',
          undefined,
          pluginName(state.plugins, settingsStyleWriteLockHolder ?? ''),
        ),
        document.createTextNode(`（${settingsStyleWriteLockHolder ?? ''}）`),
      );
      styleSection.appendChild(styleHolder);

      const styleMounters = el('p', 'sp-nav-claimants');
      styleMounters.textContent = `已挂载 style.settings 的启用插件（按顺序）：${settingsStyleMounters
        .map((id) => pluginName(state.plugins, id))
        .join('、')}。排序最靠后者持有写权。`;
      styleSection.appendChild(styleMounters);
    }

    body.appendChild(styleSection);

    body.appendChild(
      el(
        'p',
        'sp-notice',
        '冲突与权限仅用于提示与协调：系统层不参与冲突检测，也不会禁用任何插件。',
      ),
    );
  }

  return { element, refresh, activate: refresh };
}
