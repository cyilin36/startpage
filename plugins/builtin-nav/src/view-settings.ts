import type { PluginSettingsSchema } from '@shared';
import { COLUMN_OPTIONS, createDefaultViewConfig } from './model';

const defaults = createDefaultViewConfig();

export const navSettings: PluginSettingsSchema = {
  version: 1,
  sections: [{
    id: 'view', title: '导航视图', description: '调整导航卡片的显示方式。',
    fields: [
      { key: 'view.openMode', type: 'select', label: '默认打开方式', default: defaults.openMode, options: [
        { value: 'current', label: '当前标签页' },
        { value: 'new-tab', label: '新标签页' },
      ] },
      { key: 'view.showNames', type: 'boolean', label: '显示站点名称', default: defaults.showNames },
      { key: 'view.iconSize', type: 'range', label: '图标尺寸（px）', min: 24, max: 72, step: 2, default: defaults.iconSize },
      { key: 'view.columns', type: 'select', label: '每行列数', default: String(defaults.columns), options: COLUMN_OPTIONS.map(n => ({ value: String(n), label: n ? `${n} 列` : '自适应' })) },
      { key: 'view.showEnvTabs', type: 'boolean', label: '显示网址切换按钮', default: defaults.showEnvTabs },
      { key: 'view.groupTitleColor', type: 'color', label: '分组名称颜色', default: defaults.groupTitleColor },
      { key: 'view.cardBackground', type: 'color', label: '卡片背景颜色', default: defaults.cardBackground },
      { key: 'view.siteTextColor', type: 'color', label: '站点文字颜色', default: defaults.siteTextColor },
    ],
  }],
};
