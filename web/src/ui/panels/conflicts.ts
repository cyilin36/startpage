/**
 * 冲突面板：展示标识冲突与 `data.nav` 写权归属。
 *
 * 冲突仅作提示，不阻止插件运行；系统层本身不声明任何插件标识。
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
    el('h3', 'sp-panel-title', '标识冲突'),
    el(
      'p',
      'sp-panel-desc',
      '启用中的多个插件声明了同一标识时在此提示；冲突不阻止插件运行。',
    ),
  );
  head.append(headText);

  const body = el('div', 'sp-conflicts-body');
  element.append(head, body);

  function refresh(state: HostState): void {
    body.replaceChildren();
    const { conflicts, navClaimants, navWriteLockHolder } = state.conflicts;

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
        cardHead.appendChild(
          el('span', 'sp-muted', `涉及 ${conflict.pluginIds.length} 个插件`),
        );
        card.appendChild(cardHead);

        const members = el('div', 'sp-conflict-members');
        for (const pluginId of conflict.pluginIds) {
          const name = pluginName(state.plugins, pluginId);
          const chip = el('span', 'sp-chip sp-chip-strong', name);
          chip.title = pluginId;
          chip.dataset.pluginId = pluginId;
          members.appendChild(chip);
        }
        card.appendChild(members);
        list.appendChild(card);
      }
      body.appendChild(list);
    }

    const navSection = el('section', 'sp-section');
    navSection.dataset.role = 'nav-write-lock';
    navSection.appendChild(el('h4', 'sp-section-title', '导航数据写权'));

    if (navWriteLockHolder) {
      const holder = el('p', 'sp-nav-owner');
      holder.append(
        document.createTextNode('当前写权持有者：'),
        el('strong', undefined, pluginName(state.plugins, navWriteLockHolder)),
        document.createTextNode(`（${navWriteLockHolder}）`),
      );
      navSection.appendChild(holder);
    } else if (navClaimants.length > 0) {
      navSection.appendChild(
        el('p', 'sp-nav-owner sp-muted', '暂无插件持有写权，所有声明者当前均不可写。'),
      );
    } else {
      navSection.appendChild(
        el('p', 'sp-nav-owner sp-muted', '当前没有启用插件声明 data.nav，导航数据无人可写。'),
      );
    }

    if (navClaimants.length > 0) {
      const claimants = el('p', 'sp-nav-claimants');
      claimants.textContent = `声明写权的启用插件（按顺序）：${navClaimants
        .map((id) => pluginName(state.plugins, id))
        .join('、')}。排序最靠后者持有写权。`;
      navSection.appendChild(claimants);
    }

    body.appendChild(navSection);
    body.appendChild(
      el(
        'p',
        'sp-notice',
        '标识冲突与写权仅用于提示与协调：系统层不参与冲突检测，也不会禁用任何插件。',
      ),
    );
  }

  return { element, refresh, activate: refresh };
}
