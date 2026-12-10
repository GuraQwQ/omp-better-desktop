import type { Language } from './types';

export type GenUIUsage = 'explicit' | 'auto' | 'prefer';
export const GENUI_USAGE: Record<GenUIUsage, { label: string; labelEn: string; hint: string; hintEn: string; instruction: string; instructionEn: string }> = {
  explicit: {
    label: '仅明确要求时', labelEn: 'Only when requested',
    hint: '用户明确要求交互界面时使用。', hintEn: 'Use interactive interfaces when the user explicitly asks for them.',
    instruction: '仅当用户明确要求可交互界面、生成式UI或HTML界面时生成界面，其余回答使用Markdown。',
    instructionEn: 'Generate interactive UI only when explicitly requested by the user; otherwise answer in Markdown.',
  },
  auto: {
    label: '适合时使用', labelEn: 'When useful',
    hint: '适合比较、配置、筛选或分步学习时使用。', hintEn: 'Use interfaces for comparisons, configuration, filtering, or step-by-step learning when helpful.',
    instruction: '当交互能帮助用户比较、配置、筛选、探索或分步学习时，主动使用界面；普通解释继续使用Markdown。',
    instructionEn: 'Use interactive UI when comparing, configuring, filtering, exploring, or learning step by step; use Markdown for plain explanations.',
  },
  prefer: {
    label: '优先使用', labelEn: 'Prefer interactive UI',
    hint: '适合交互的内容优先呈现为界面。', hintEn: 'Prefer interactive interfaces whenever the content benefits from interaction.',
    instruction: '优先把适合交互的讲解、选择、练习、配置和数据探索呈现为界面；简短答复、纯代码和无交互收益的内容使用Markdown。',
    instructionEn: 'Prefer interactive UI for explanations, choices, exercises, configuration, and exploration; use Markdown for short replies or plain code.',
  },
};
export type GenUIGroup = 'layout' | 'text' | 'forms' | 'tables' | 'charts' | 'maps' | 'math' | 'media';
export type GenUIField = { name: string; type: string; optional?: boolean };
export type GenUIComponent = { name: string; group: GenUIGroup; label: string; labelEn: string; fields: GenUIField[] };
export const GENUI_GROUPS: Record<GenUIGroup, { label: string; labelEn: string }> = {
  layout: { label: '布局', labelEn: 'Layout' }, text: { label: '文本', labelEn: 'Text' }, forms: { label: '表单', labelEn: 'Forms' }, tables: { label: '表格', labelEn: 'Tables' }, charts: { label: '图表', labelEn: 'Charts' }, maps: { label: '地图', labelEn: 'Maps' }, math: { label: '数学', labelEn: 'Math' }, media: { label: '媒体', labelEn: 'Media' },
};
const field = (name: string, type: string, optional = false): GenUIField => ({ name, type, optional });
export const GENUI_COMPONENTS: GenUIComponent[] = [
  { name: 'Col', group: 'layout', label: '纵向布局', labelEn: 'Column', fields: [field('children', 'children'), field('gap', 'number', true)] },
  { name: 'Row', group: 'layout', label: '横向布局', labelEn: 'Row', fields: [field('children', 'children'), field('gap', 'number', true)] },
  { name: 'Grid', group: 'layout', label: '网格', labelEn: 'Grid', fields: [field('children', 'children'), field('columns', 'number', true), field('gap', 'number', true)] },
  { name: 'Card', group: 'layout', label: '卡片', labelEn: 'Card', fields: [field('children', 'children'), field('title', 'string', true)] },
  { name: 'Box', group: 'layout', label: '容器', labelEn: 'Container', fields: [field('children', 'children'), field('padding', 'number', true)] },
  { name: 'Tabs', group: 'layout', label: '标签页', labelEn: 'Tabs', fields: [field('name', 'string'), field('labels', 'strings'), field('children', 'children'), field('value', 'reactiveNumber', true)] },
  { name: 'Accordion', group: 'layout', label: '折叠区', labelEn: 'Accordion', fields: [field('name', 'string'), field('label', 'string'), field('children', 'componentOrList'), field('value', 'reactiveBoolean', true)] },
  { name: 'Divider', group: 'layout', label: '分隔线', labelEn: 'Divider', fields: [] },
  { name: 'Spacer', group: 'layout', label: '间距', labelEn: 'Spacing', fields: [field('size', 'number', true)] },
  { name: 'Title', group: 'text', label: '标题', labelEn: 'Heading', fields: [field('text', 'string'), field('level', 'number', true)] },
  { name: 'Text', group: 'text', label: '正文', labelEn: 'Body text', fields: [field('text', 'string')] },
  { name: 'Caption', group: 'text', label: '说明', labelEn: 'Caption', fields: [field('text', 'string')] },
  { name: 'Badge', group: 'text', label: '状态标签', labelEn: 'Status badge', fields: [field('text', 'string'), field('tone', 'neutral|success|warning|danger', true)] },
  { name: 'Stat', group: 'text', label: '指标卡', labelEn: 'Metric card', fields: [field('label', 'string'), field('value', 'string'), field('delta', 'string', true), field('tone', 'neutral|success|warning|danger', true), field('hint', 'string', true)] },
  { name: 'Markdown', group: 'text', label: 'Markdown', labelEn: 'Markdown', fields: [field('text', 'string')] },
  { name: 'Code', group: 'text', label: '代码', labelEn: 'Code', fields: [field('text', 'string'), field('language', 'string', true)] },
  { name: 'CodeSnippet', group: 'text', label: '行号代码', labelEn: 'Code snippet', fields: [field('code', 'string'), field('language', 'string', true), field('path', 'string', true), field('startLine', 'number', true)] },
  { name: 'DiffView', group: 'text', label: '差异对比', labelEn: 'Diff view', fields: [field('before', 'string'), field('after', 'string'), field('title', 'string', true), field('mode', 'unified|split', true)] },
  { name: 'FileLink', group: 'text', label: '文件跳转', labelEn: 'File link', fields: [field('path', 'string'), field('label', 'string', true), field('line', 'number', true)] },
  { name: 'Link', group: 'text', label: '链接', labelEn: 'Link', fields: [field('label', 'string'), field('url', 'string')] },
  { name: 'List', group: 'text', label: '列表', labelEn: 'List', fields: [field('items', 'strings')] },
  { name: 'Input', group: 'forms', label: '输入框', labelEn: 'Text input', fields: [field('name', 'string'), field('label', 'string'), field('value', 'reactiveString', true), field('placeholder', 'string', true)] },
  { name: 'TextArea', group: 'forms', label: '多行输入', labelEn: 'Multiline input', fields: [field('name', 'string'), field('label', 'string'), field('value', 'reactiveString', true)] },
  { name: 'NumberInput', group: 'forms', label: '数字输入', labelEn: 'Number input', fields: [field('name', 'string'), field('label', 'string'), field('value', 'reactiveNumber', true)] },
  { name: 'Select', group: 'forms', label: '选择框', labelEn: 'Select', fields: [field('name', 'string'), field('label', 'string'), field('options', 'strings'), field('value', 'reactiveString', true)] },
  { name: 'Checkbox', group: 'forms', label: '复选框', labelEn: 'Checkbox', fields: [field('name', 'string'), field('label', 'string'), field('value', 'reactiveBoolean', true)] },
  { name: 'Slider', group: 'forms', label: '滑块', labelEn: 'Slider', fields: [field('name', 'string'), field('label', 'string'), field('min', 'number'), field('max', 'number'), field('value', 'reactiveNumberOrRange', true), field('step', 'number', true)] },
  { name: 'SwitchGroup', group: 'forms', label: '开关组', labelEn: 'Switch group', fields: [field('name', 'string'), field('label', 'string'), field('options', 'strings'), field('value', 'reactiveStrings', true)] },
  { name: 'DatePicker', group: 'forms', label: '日期', labelEn: 'Date picker', fields: [field('name', 'string'), field('label', 'string'), field('value', 'reactiveString', true)] },
  { name: 'Button', group: 'forms', label: '按钮', labelEn: 'Button', fields: [field('label', 'string'), field('action', 'action', true)] },
  { name: 'Form', group: 'forms', label: '表单', labelEn: 'Form', fields: [field('children', 'children'), field('name', 'string', true)] },
  { name: 'Table', group: 'tables', label: '表格', labelEn: 'Table', fields: [field('columns', 'strings'), field('rows', 'rows'), field('caption', 'string', true), field('searchable', 'boolean', true), field('sortable', 'boolean', true), field('pageSize', 'number', true)] },
  { name: 'LineChart', group: 'charts', label: '折线图', labelEn: 'Line chart', fields: [field('labels', 'strings'), field('values', 'numbers'), field('title', 'string', true), field('series', 'series', true), field('yLabel', 'string', true)] },
  { name: 'BarChart', group: 'charts', label: '柱状图', labelEn: 'Bar chart', fields: [field('labels', 'strings'), field('values', 'numbers'), field('title', 'string', true), field('series', 'series', true), field('yLabel', 'string', true)] },
  { name: 'PieChart', group: 'charts', label: '饼图', labelEn: 'Pie chart', fields: [field('labels', 'strings'), field('values', 'numbers'), field('title', 'string', true)] },
  { name: 'Diagram', group: 'charts', label: '流程图/时序图', labelEn: 'Diagram', fields: [field('source', 'string'), field('title', 'string', true)] },
  { name: 'Map', group: 'maps', label: '地图', labelEn: 'Map', fields: [field('longitude', 'number'), field('latitude', 'number'), field('zoom', 'number', true), field('label', 'string', true)] },
  { name: 'Math', group: 'math', label: '公式', labelEn: 'Formula', fields: [field('expression', 'string'), field('display', 'boolean', true)] },
  { name: 'Image', group: 'media', label: '图片', labelEn: 'Image', fields: [field('url', 'string'), field('alt', 'string'), field('source', 'string', true)] },
  { name: 'Svg', group: 'media', label: 'SVG 绘图', labelEn: 'SVG drawing', fields: [field('markup', 'string'), field('alt', 'string')] },
  { name: 'Video', group: 'media', label: '视频', labelEn: 'Video', fields: [field('url', 'string'), field('title', 'string')] },
  { name: 'Audio', group: 'media', label: '音频', labelEn: 'Audio', fields: [field('url', 'string'), field('title', 'string')] },
];
export const GENUI_FEATURES = {
  theme: { label: '跟随明暗主题', enabled: true, hint: '用宿主语义颜色呈现界面。', labelEn: 'Follow light and dark themes', hintEn: 'Use the host semantic colors.' },
  streaming: { label: '跟随生成进度实时预览', enabled: false, hint: '关闭时等待界面完整；开启后随源码增量实时更新。', labelEn: 'Preview while generating', hintEn: 'Wait for the complete interface when off; update as source arrives when on.' },
  state: { label: '本地交互状态', enabled: true, hint: '输入和筛选在本地更新。', labelEn: 'Local interaction state', hintEn: 'Inputs and filters update locally.' },
  actions: { label: '动作回传', enabled: true, hint: '允许按钮把用户意图发送到当前会话。', labelEn: 'Send actions to the conversation', hintEn: 'Let buttons send the user\'s intent to the current conversation.' },
  html: { label: 'HTML 文档', enabled: true, hint: '在独立文档中呈现 HTML、CSS 和 SVG。', labelEn: 'HTML documents', hintEn: 'Render HTML, CSS, and SVG in an independent document.' },
  scripts: { label: 'HTML 脚本', enabled: true, hint: '源码接收完成后运行文档脚本。', labelEn: 'HTML scripts', hintEn: 'Run document scripts after the source is complete.' },
  hostCalls: { label: '宿主能力调用', enabled: true, hint: '允许使用下方选中的项目读取与桌面能力。', labelEn: 'Host capabilities', hintEn: 'Allow the selected workspace and desktop capabilities below.' },
  diagnostics: { label: '详细诊断', enabled: false, hint: '显示结构化的组件和能力错误。', labelEn: 'Detailed diagnostics', hintEn: 'Show structured component and capability errors.' },
  repair: { label: '模型修复', enabled: false, hint: '让当前模型复查已生成的界面并按需修复。', labelEn: 'Model repair', hintEn: 'Ask the current model to review the generated interface and fix problems as needed.' },
  autoRepair: { label: '自动修复', enabled: false, hint: '新界面出现渲染问题时，请模型修复一次。', labelEn: 'Automatic repair', hintEn: 'Ask the model to fix rendering problems once per new interface.' },
  autoReview: { label: '自动复查', enabled: false, hint: '新界面完成后自动复查一次，发现问题时应用修复。', labelEn: 'Automatic review', hintEn: 'Review each new interface once after generation and apply any fix.' },
  verify: { label: '渲染复验', enabled: false, hint: '检查界面的空白、溢出、媒体失败与表单有效性。', labelEn: 'Verify rendering', hintEn: 'Check empty content, overflow, broken media, and form validity.' },
  persistence: { label: '持久化状态', enabled: false, hint: '保存源码与输入状态，重开后恢复。', labelEn: 'Persist interface state', hintEn: 'Save source and input state and restore them when reopened.' },
  iterate: { label: '就地迭代与版本切换', enabled: true, hint: '支持基于当前界面继续修改，并在同一卡片内切换修订版本。', labelEn: 'In-place iteration & versions', hintEn: 'Iterate on an interface in place and switch between revisions.' },
  workspaceActions: { label: '宽屏、钉选与产物导出', enabled: false, hint: '在界面顶部或悬停角标显示宽屏展开、钉选到右侧栏、保存为产物与导出独立文件按钮。', labelEn: 'Expand, pin & export actions', hintEn: 'Show expand, pin to side panel, save as artifact, and standalone export buttons.' },
  showSource: { label: '显示源码查看按钮', labelEn: 'Show source viewer button', enabled: false, hint: '在界面下方留白显示小图标，原位展开源码。', hintEn: 'Show a small icon below the interface to expand its source.' },
  showFrame: { label: '显示类型外框', labelEn: 'Show interface frame', enabled: true, hint: '在界面外显示类型名和边框。', hintEn: 'Show the interface type and surrounding frame.' },
  visualEnhancements: { label: '渐变和交互动效', labelEn: 'Gradients and interaction motion', enabled: false, hint: '预填渐变、展开过渡和按钮反馈，HTML 可覆盖样式。', hintEn: 'Provide gradients, reveal transitions, and button feedback. HTML can override the styles.' },
  sideQuestions: { label: '允许旁问使用', labelEn: 'Allow in side questions', enabled: false, hint: '旁问也可生成和显示交互界面。', hintEn: 'Generate and show interactive interfaces in side questions.' },
} as const;
export type GenUIFeature = keyof typeof GENUI_FEATURES;
export const GENUI_CAPABILITIES = [
  { name: 'workspace.files', label: '列出项目文件', labelEn: 'List project files', args: '{}', defaultEnabled: true },
  { name: 'workspace.tree', label: '按目录浏览项目树', labelEn: 'Browse directory tree', args: '{path?:string}', defaultEnabled: true },
  { name: 'workspace.read', label: '读取项目文本', labelEn: 'Read project text', args: '{path:string}', defaultEnabled: true },
  { name: 'workspace.status', label: '读取 Git 状态', labelEn: 'Read Git status', args: '{}', defaultEnabled: true },
  { name: 'workspace.diff', label: '读取 Git 改动', labelEn: 'Read Git changes', args: '{}', defaultEnabled: true },
  { name: 'workspace.search', label: '搜索项目文本', labelEn: 'Search project text', args: '{query:string,limit?:number}', defaultEnabled: true },
  { name: 'desktop.open_file', label: '在内置编辑器打开文件', labelEn: 'Open file in built-in editor', args: '{path:string,line?:number}', defaultEnabled: true },
  { name: 'desktop.copy', label: '写入剪贴板', labelEn: 'Copy text to clipboard', args: '{text:string}', defaultEnabled: true },
  { name: 'workspace.write_file', label: '受控写入项目文件（需确认）', labelEn: 'Write project file (requires confirmation)', args: '{path:string,content:string,reason?:string}', defaultEnabled: false },
] as const;
export interface GenUIConfiguration {
  enabled: boolean;
  usage: GenUIUsage;
  components: string[];
  features: Record<GenUIFeature, boolean>;
  capabilities: string[];
}
export function normalizeGenUIConfiguration(value?: unknown): GenUIConfiguration {
  const input = value && typeof value === 'object' ? value as Partial<GenUIConfiguration> : {};
  const names = new Set(GENUI_COMPONENTS.map(component => component.name));
  const capabilityNames = new Set<string>(GENUI_CAPABILITIES.map(capability => capability.name));
  return {
    enabled: input.enabled === true,
    usage: input.usage === 'explicit' || input.usage === 'prefer' ? input.usage : 'auto',
    components: Array.isArray(input.components) ? [...new Set(input.components)].filter(name => names.has(name)) : GENUI_COMPONENTS.filter(component => !['charts', 'maps', 'math', 'media'].includes(component.group)).map(component => component.name),
    features: Object.fromEntries(Object.entries(GENUI_FEATURES).map(([name, feature]) => [name, typeof input.features?.[name as GenUIFeature] === 'boolean' ? input.features[name as GenUIFeature] : feature.enabled])) as GenUIConfiguration['features'],
    capabilities: Array.isArray(input.capabilities) ? [...new Set(input.capabilities)].filter(name => capabilityNames.has(name)) : GENUI_CAPABILITIES.filter(capability => capability.defaultEnabled).map(capability => capability.name),
  };
}
export const genUIConfigurationKey = (configuration: unknown) => JSON.stringify(normalizeGenUIConfiguration(configuration));
export function genUIRuntimeConfigurationKey(configuration: unknown): string {
  const config = normalizeGenUIConfiguration(configuration);
  const { showSource, showFrame, visualEnhancements, sideQuestions, workspaceActions, iterate, ...features } = config.features;
  return JSON.stringify({ enabled: config.enabled, components: config.components, features, capabilities: config.capabilities });
}
export function exposedGenUIFields(component: GenUIComponent, config: GenUIConfiguration): GenUIField[] {
  return component.fields.filter(prop => prop.type !== 'action' || config.features.actions || config.features.state).map(prop => config.features.state ? prop : { ...prop, type: ({ reactiveStrings: 'strings', reactiveNumberOrRange: 'numberOrRange' }[prop.type] ?? prop.type.replace(/^reactive/, '').toLowerCase()) });
}
export function buildGenUIInstructions(value: unknown, language: Language = 'zh'): string {
  const config = normalizeGenUIConfiguration(value);
  if (!config.enabled) return '';
  const en = language === 'en';
  const components = GENUI_COMPONENTS.filter(component => config.components.includes(component.name));
  const has = (name: string) => components.some(component => component.name === name);
  const lines = [
    en ? GENUI_USAGE[config.usage].instructionEn : GENUI_USAGE[config.usage].instruction,
    en ? 'Use an `openui` fenced block for OpenUI Lang. Start with `root = Component(...)`, one statement per line, positional arguments matching the signatures below.' : '生成式界面使用 openui 代码围栏输出 OpenUI Lang。由 root = Component(...) 开始，每个语句独立一行，位置参数严格按以下签名排列。',
  ];
  for (const component of components) lines.push(`${component.name}(${exposedGenUIFields(component, config).map(prop => `${prop.name}${prop.optional ? '?' : ''}:${prop.type}`).join(', ')})`);
  if (has('Tabs')) lines.push(en ? 'Tabs: labels and children match by order; value is the 0-based active index; switching tabs preserves inputs.' : 'Tabs 的 labels 与 children 按相同顺序对应，value 为从 0 开始的选中项；切换标签页保留各页输入。');
  if (has('Accordion')) lines.push(en ? 'Accordion: children accepts one component or a list; value controls initial open state.' : 'Accordion 的 children 可传单个组件或组件列表，value 表示初始是否展开。');
  if (has('SwitchGroup')) lines.push(en ? 'SwitchGroup: value is an array of enabled option strings.' : 'SwitchGroup 的 value 为已开启选项的字符串数组。');
  if (has('Slider')) lines.push(en ? 'Slider: value is a number or [start, end]; step defaults to 1; max is always selectable and range ends cannot cross.' : 'Slider 的 value 可为单个数值或 [起点,终点]；step 默认 1；最大值始终可选，范围端点不能交叉。');
  if (has('Table')) lines.push(en ? 'Table supports client-side sorting, search filtering, pagination, and CSV/Markdown copy.' : 'Table 内置排序、搜索筛选、分页与一键复制 CSV/Markdown。');
  if (has('LineChart') || has('BarChart')) lines.push(en ? 'LineChart/BarChart accept optional series=[{name,values}] for multi-series comparison and yLabel.' : 'LineChart/BarChart 可选传 series=[{name,values}] 实现多系列对比，以及 yLabel 设置纵轴单位。');
  if (has('Diagram')) lines.push(en ? 'Diagram renders Mermaid-style flowchart/graph (TD/LR), sequenceDiagram, or stateDiagram-v2 into themed SVG.' : 'Diagram 支持 Mermaid 风格的 flowchart/graph (TD/LR)、sequenceDiagram 与 stateDiagram-v2 声明式绘图。');
  if (config.features.state) lines.push(en ? 'Declare local state with $var and pass to reactive props; mutate locally with @Set($var, value) and @Reset($var).' : '本地状态用 $变量声明并传入 reactive 参数（普通组件名不带 $），可用 @Set($变量, 值) 与 @Reset($变量) 本地更新。');
  if (config.features.actions) lines.push(en ? 'Button actions support @ToAssistant("user intent", {onlyNeededFields}).' : '按钮动作可用 @ToAssistant("用户意图", {字段名: 值})，第二个参数只放执行该动作需要的数据。');
  if (config.features.hostCalls) {
    for (const capability of GENUI_CAPABILITIES.filter(item => config.capabilities.includes(item.name))) {
      lines.push(en ? `Host capability ${capability.name}(${capability.args}): Query("${capability.name}", args, fallback) or window.ompUI.call.` : `宿主能力 ${capability.name}(${capability.args})：OpenUI 用 Query("${capability.name}", ${capability.args}, 默认值) 与 @Run(data)；HTML 用 window.ompUI.call。`);
    }
  }
  if (config.features.html) lines.push(en ? 'Use `genui-html` for custom HTML/CSS/SVG, or `genui-svg` for standalone SVG drawings.' : '需要自由 HTML/CSS/SVG 时用 genui-html 围栏；独立矢量图用 genui-svg 围栏。');
  if (config.features.html || has('Image') || has('Video')) {
    lines.push(en ? 'Reference uploaded session media directly via `omp-media:<id>` in Image/Video or HTML img/video src (and window.ompUI.mediaUrl(ref) in JS). Never inline base64 or local file paths.' : '会话媒体清单中的 omp-media: 标识可直接用于 Image、Video、HTML img/video src，或在 HTML 脚本中通过 window.ompUI.mediaUrl("omp-media:...") 解析；不要写入原始本地路径或 Base64。');
  }
  if (config.features.html || has('Image') || has('Link')) {
    lines.push(en ? 'Verify external links and image URLs with enabled search/browser tools before embedding; cite source pages.' : '引用外部资料和图片前先用已启用工具核对原页面与 HTTPS 直链，并标注来源链接。');
  }
  if (config.features.html || has('Svg')) {
    lines.push(en ? 'Self-contained SVGs should specify viewBox, readable labels, and alt/title.' : '自包含 SVG 请提供 viewBox、可读标签和 alt/title，适配窄宽度。');
  }
  if (has('Svg')) lines.push(en ? 'OpenUI SVG component: Svg("full svg markup", "alt text").' : 'OpenUI 绘图使用 Svg("完整 SVG 源码", "替代文本")。');
  if (config.features.html && config.features.scripts) {
    lines.push(en ? 'HTML scripts run after source completion (inline classic or module script, use addEventListener).' : 'HTML 脚本在源码完成后执行，使用内联 script（支持 type="module"）并用 addEventListener 绑定事件。');
    if (config.features.state) lines.push(en ? 'Use window.ompUI.getState()/setState(obj) for local state; named form controls restore automatically.' : '通过 window.ompUI.getState()/setState(对象) 更新本地状态，带 name 的表单控件会自动恢复。');
    if (config.features.actions) lines.push(en ? 'Use window.ompUI.sendMessage(text, optionalContext) to send user intent back to the chat.' : '通过 window.ompUI.sendMessage(文本, 可选动作数据) 回传用户意图。');
  }
  if (config.features.iterate) {
    lines.push(en ? 'When the user requests an in-place revision with omp-genui-target and omp-genui-base, place `// omp-genui-target: <id>` and `// omp-genui-base: <rev>` (or `<!-- ... -->` for HTML/SVG) at the top of the updated fenced block.' : '收到带 omp-genui-target 与 omp-genui-base 的就地迭代请求时，在新代码围栏首行放置 `// omp-genui-target: <id>` 与 `// omp-genui-base: <rev>`（HTML/SVG 用 `<!-- ... -->`），即可就地升级原界面并保留用户输入。');
  }
  if (config.features.html && config.features.visualEnhancements) {
    lines.push(en ? 'Optional classes: .omp-ui-gradient, .omp-ui-disclosure (details), .omp-ui-button (overridable via CSS).' : 'HTML 可使用 .omp-ui-gradient、.omp-ui-disclosure（原生 details）和 .omp-ui-button，可用自定义 CSS 覆盖。');
  }
  if (config.features.theme) {
    lines.push(en ? 'Theme tokens: --genui-surface, --genui-surface-subtle, --genui-text, --genui-muted, --genui-border, --genui-accent, --genui-accent-soft, --genui-on-accent, --genui-success, --genui-warning, --genui-danger, --genui-radius, --genui-font-mono.' : '主题令牌：--genui-surface、--genui-surface-subtle、--genui-text、--genui-muted、--genui-border、--genui-accent、--genui-accent-soft、--genui-on-accent、--genui-success、--genui-warning、--genui-danger、--genui-radius、--genui-font-mono。');
  }
  return lines.join('\n');
}
