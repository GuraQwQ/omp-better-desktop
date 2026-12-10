export type GenUIUsage = 'explicit' | 'auto' | 'prefer';
export const GENUI_USAGE: Record<GenUIUsage, { label: string; labelEn: string; hint: string; hintEn: string; instruction: string }> = {
  explicit: { label: '仅明确要求时', labelEn: 'Only when requested', hint: '用户明确要求交互界面时使用。', hintEn: 'Use interactive interfaces when the user explicitly asks for them.', instruction: '仅当用户明确要求可交互界面、生成式UI或HTML界面时生成界面，其余回答使用Markdown。' },
  auto: { label: '适合时使用', labelEn: 'When useful', hint: '适合比较、配置、筛选或分步学习时使用。', hintEn: 'Use interfaces for comparisons, configuration, filtering, or step-by-step learning when helpful.', instruction: '当交互能帮助用户比较、配置、筛选、探索或分步学习时，主动使用界面；普通解释继续使用Markdown。' },
  prefer: { label: '优先使用', labelEn: 'Prefer interactive UI', hint: '适合交互的内容优先呈现为界面。', hintEn: 'Prefer interactive interfaces whenever the content benefits from interaction.', instruction: '优先把适合交互的讲解、选择、练习、配置和数据探索呈现为界面；简短答复、纯代码和无交互收益的内容使用Markdown。' },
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
  { name: 'Markdown', group: 'text', label: 'Markdown', labelEn: 'Markdown', fields: [field('text', 'string')] },
  { name: 'Code', group: 'text', label: '代码', labelEn: 'Code', fields: [field('text', 'string'), field('language', 'string', true)] },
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
  { name: 'Table', group: 'tables', label: '表格', labelEn: 'Table', fields: [field('columns', 'strings'), field('rows', 'rows'), field('caption', 'string', true)] },
  { name: 'LineChart', group: 'charts', label: '折线图', labelEn: 'Line chart', fields: [field('labels', 'strings'), field('values', 'numbers'), field('title', 'string', true)] },
  { name: 'BarChart', group: 'charts', label: '柱状图', labelEn: 'Bar chart', fields: [field('labels', 'strings'), field('values', 'numbers'), field('title', 'string', true)] },
  { name: 'PieChart', group: 'charts', label: '饼图', labelEn: 'Pie chart', fields: [field('labels', 'strings'), field('values', 'numbers'), field('title', 'string', true)] },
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
  hostCalls: { label: '宿主能力调用', enabled: true, hint: '允许使用下方选中的项目读取能力。', labelEn: 'Host capabilities', hintEn: 'Allow the selected project reading capabilities below.' },
  diagnostics: { label: '详细诊断', enabled: false, hint: '显示结构化的组件和能力错误。', labelEn: 'Detailed diagnostics', hintEn: 'Show structured component and capability errors.' },
  repair: { label: '模型修复', enabled: false, hint: '让当前模型复查已生成的界面并按需修复。', labelEn: 'Model repair', hintEn: 'Ask the current model to review the generated interface and fix problems as needed.' },
  autoRepair: { label: '自动修复', enabled: false, hint: '新界面出现渲染问题时，请模型修复一次。', labelEn: 'Automatic repair', hintEn: 'Ask the model to fix rendering problems once per new interface.' },
  autoReview: { label: '自动复查', enabled: false, hint: '新界面完成后自动复查一次，发现问题时应用修复。', labelEn: 'Automatic review', hintEn: 'Review each new interface once after generation and apply any fix.' },
  verify: { label: '渲染复验', enabled: false, hint: '检查界面的空白、溢出与表单有效性。', labelEn: 'Verify rendering', hintEn: 'Check empty content, overflow, and form validity.' },
  persistence: { label: '持久化状态', enabled: false, hint: '保存源码与输入状态，重开后恢复。', labelEn: 'Persist interface state', hintEn: 'Save source and input state and restore them when reopened.' },
  showSource: { label: '显示源码查看按钮', labelEn: 'Show source viewer button', enabled: false, hint: '在界面下方留白显示小图标，原位展开源码。', hintEn: 'Show a small icon below the interface to expand its source.' },
  showFrame: { label: '显示类型外框', labelEn: 'Show interface frame', enabled: true, hint: '在界面外显示类型名和边框。', hintEn: 'Show the interface type and surrounding frame.' },
  visualEnhancements: { label: '渐变和交互动效', labelEn: 'Gradients and interaction motion', enabled: false, hint: '预填渐变、展开过渡和按钮反馈，HTML 可覆盖样式。', hintEn: 'Provide gradients, reveal transitions, and button feedback. HTML can override the styles.' },
  sideQuestions: { label: '允许旁问使用', labelEn: 'Allow in side questions', enabled: false, hint: '旁问也可生成和显示交互界面。', hintEn: 'Generate and show interactive interfaces in side questions.' },
} as const;
export type GenUIFeature = keyof typeof GENUI_FEATURES;
export const GENUI_CAPABILITIES = [
  { name: 'workspace.files', label: '列出项目文件', labelEn: 'List project files', args: '{}' },
  { name: 'workspace.read', label: '读取项目文本', labelEn: 'Read project text', args: '{path:string}' },
  { name: 'workspace.diff', label: '读取 Git 改动', labelEn: 'Read Git changes', args: '{}' },
  { name: 'workspace.search', label: '搜索项目文本', labelEn: 'Search project text', args: '{query:string,limit?:number}' },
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
    capabilities: Array.isArray(input.capabilities) ? [...new Set(input.capabilities)].filter(name => capabilityNames.has(name)) : GENUI_CAPABILITIES.map(capability => capability.name),
  };
}
export const genUIConfigurationKey = (configuration: unknown) => JSON.stringify(normalizeGenUIConfiguration(configuration));
export function genUIRuntimeConfigurationKey(configuration: unknown): string {
  const config = normalizeGenUIConfiguration(configuration);
  const { showSource, showFrame, visualEnhancements, sideQuestions, ...features } = config.features;
  return JSON.stringify({ enabled: config.enabled, components: config.components, features, capabilities: config.capabilities });
}
export function exposedGenUIFields(component: GenUIComponent, config: GenUIConfiguration): GenUIField[] {
  return component.fields.filter(prop => prop.type !== 'action' || config.features.actions || config.features.state).map(prop => config.features.state ? prop : { ...prop, type: ({ reactiveStrings: 'strings', reactiveNumberOrRange: 'numberOrRange' }[prop.type] ?? prop.type.replace(/^reactive/, '').toLowerCase()) });
}
export function buildGenUIInstructions(value: unknown): string {
  const config = normalizeGenUIConfiguration(value);
  if (!config.enabled) return '';
  const components = GENUI_COMPONENTS.filter(component => config.components.includes(component.name));
  const lines = [GENUI_USAGE[config.usage].instruction, '生成式界面使用 openui 代码围栏输出 OpenUI Lang。', 'OpenUI 由 root = Component(...) 开始，每个语句独立一行。位置参数严格按以下签名排列，可引用其他语句名。'];
  for (const component of components) lines.push(`${component.name}(${exposedGenUIFields(component, config).map(prop => `${prop.name}${prop.optional ? '?' : ''}:${prop.type}`).join(', ')})`);
  if (components.some(component => component.name === 'Tabs')) lines.push('Tabs的labels与children按相同顺序对应，value为从0开始的选中项；切换标签页保留各页输入。');
  if (components.some(component => component.name === 'Accordion')) lines.push('Accordion 的 children 可传单个组件或组件列表，value 表示初始是否展开。例如 Accordion("sources", "资料", [Link("原文", "https://example.org")], false)。');
  if (components.some(component => component.name === 'SwitchGroup')) lines.push('SwitchGroup的value为已开启选项的字符串数组，各选项可独立切换。');
  if (components.some(component => component.name === 'Slider')) lines.push('Slider的value可为单个数值或[起点,终点]；step设置步长，默认为1；最大值始终可选，最后一段可以小于step，范围端点不能交叉。');
  if (config.features.state) lines.push('本地状态用 $变量声明并传入 reactive 参数；普通组件名称不带 $。例如 $name = ""，input = Input("name", "姓名", $name)。');
  if (config.features.actions) lines.push('按钮动作可用 @ToAssistant("用户意图", {字段名: 值})，第二个参数只提供执行该动作需要的数据。需要提交表单时，显式传递所需字段。');
  if (config.features.state) lines.push('本地变量可使用 @Set($变量, 值) 与 @Reset($变量)，按钮点击只在本地更新。');
  if (config.features.hostCalls) for (const capability of GENUI_CAPABILITIES.filter(item => config.capabilities.includes(item.name))) lines.push(`data = Query("${capability.name}", ${capability.args}, 默认值) 读取宿主数据，可用 @Run(data) 按需重新读取。`);
  if (config.features.html) lines.push('需要自由 HTML/CSS/SVG 时，使用 genui-html 代码围栏。文档继承语义颜色 CSS 变量。');
  if (config.features.html || components.some(component => ['Image', 'Video'].includes(component.name))) lines.push('把会话媒体清单中的 omp-media: 标识直接用于 Image、Video 或 HTML 的 img/video src。不要把原始文件地址、Base64 或临时地址写进源码。');
  if (config.features.html || components.some(component => component.name === 'Image' || component.name === 'Link')) lines.push('需要真实外部资料时，先用已启用的网页搜索或浏览器工具找出处，打开原页面核对链接。图片使用已核对的 HTTPS 图片直链（可从原页 img/srcset 或 og:image 获取，相对地址基于原页网址解析）；用 Image 第三个参数或 HTML 图注链接标出来源页面。无法验证直链时只保留已核对的来源链接。');
  if (config.features.html || components.some(component => component.name === 'Svg')) lines.push('几何插图、流程图和原创示意图可写自包含 SVG，提供 viewBox、可读标签和 alt 或 title，适配窄宽度。');
  if (config.features.html) lines.push('独立绘图用 genui-svg 围栏；需要随组件状态实时变动的绘图用 genui-html 内嵌 SVG。');
  if (components.some(component => component.name === 'Svg')) lines.push('OpenUI 绘图使用 Svg("完整 SVG 源码", "替代文本")。');
  if (config.features.html && config.features.scripts) {
    lines.push('HTML 脚本在源码结束后执行，使用内联 script；绑定事件使用 addEventListener。');
    if (config.features.state) lines.push('通过 window.ompUI.getState()/setState(对象) 更新本地字段，表单通过 name 属性恢复输入。');
    if (config.features.hostCalls && config.capabilities.length) lines.push('通过 window.ompUI.call(能力名, 参数) 使用已公布能力。');
    if (config.features.actions) lines.push('通过 window.ompUI.sendMessage(文本, 可选的动作数据) 回传用户意图；动作数据只放相关字段。');
  }
  if (config.features.html && config.features.visualEnhancements) lines.push('HTML 可使用 .omp-ui-gradient、.omp-ui-disclosure（原生 details）和 .omp-ui-button，分别提供渐变、带箭头的展开过渡和按钮反馈。可用自定义 CSS 覆盖这些类或 --omp-ui-gradient、--omp-ui-transition、--omp-ui-easing。');
  if (config.features.theme) lines.push('颜色使用 --genui-surface、--genui-text、--genui-muted、--genui-border、--genui-accent、--genui-success、--genui-warning、--genui-danger。');
  return lines.join('\n');
}
