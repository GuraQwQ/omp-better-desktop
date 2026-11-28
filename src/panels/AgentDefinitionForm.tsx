import { useId, useState } from 'react';
import Select from '../components/Select';
import { lineValues, type ManagedItem } from '../lib/management';
import type { Json, Language } from '../lib/types';

const tri = [
  ['blocking', '阻塞执行', 'Blocking'],
  ['structured', '强制结构化输出', 'Require structured output'],
  ['readSummarize', '读取内容自动摘要', 'Summarize file reads'],
] as const;
const modelSwitches = [['prewalk', 'Prewalk'], ['advisor', 'Advisor']] as const;

export default function AgentDefinitionForm({ definition, editing, language, models, busy, save, cancel }: {
  definition?: ManagedItem; editing: boolean; language: Language; models: Json[]; busy: boolean;
  save: (definition: Json, scope: string) => Promise<void>; cancel: () => void;
}) {
  const zh = language === 'zh';
  const id = useId();
  const [scope, setScope] = useState('project');
  const [name, setName] = useState(editing ? definition?.name ?? '' : '');
  const [description, setDescription] = useState(definition?.description ?? '');
  const [prompt, setPrompt] = useState(definition?.systemPrompt ?? '');
  const [model, setModel] = useState<string>(Array.isArray(definition?.model) ? definition.model.join('\n') : definition?.model ?? '');
  const [effort, setEffort] = useState(definition?.thinkingLevel ?? '');
  const [toolsMode, setToolsMode] = useState(definition?.tools === undefined ? 'inherit' : 'custom');
  const [tools, setTools] = useState(definition?.tools?.join('\n') ?? '');
  const [spawnMode, setSpawnMode] = useState(definition?.spawns === '*' ? 'all' : definition?.spawns === undefined ? 'inherit' : 'custom');
  const [spawns, setSpawns] = useState(Array.isArray(definition?.spawns) ? definition.spawns.join('\n') : '');
  const [skills, setSkills] = useState(definition?.autoloadSkills?.join('\n') ?? '');
  const [toggles, setToggles] = useState<Record<string, string>>(() => Object.fromEntries(tri.map(([key]) => [key, definition?.[key] === undefined ? '' : String(definition[key])])));
  const [handoffs, setHandoffs] = useState<Record<string, string>>(() => Object.fromEntries(modelSwitches.map(([key]) => [key, String(definition?.[key] ?? '')])));
  const [output, setOutput] = useState(definition?.output === undefined ? '' : JSON.stringify(definition.output, null, 2));
  const [error, setError] = useState('');
  const inherited = zh ? '沿用默认' : 'Use default';
  const on = zh ? '开启' : 'On';
  const off = zh ? '关闭' : 'Off';
  const triOptions = [{ value: '', label: inherited }, { value: 'true', label: on }, { value: 'false', label: off }];
  const efforts = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'];
  if (effort && !efforts.includes(effort)) efforts.push(effort);
  const submit = async () => {
    setError('');
    let outputSchema: unknown;
    try { outputSchema = output.trim() ? JSON.parse(output) : undefined; }
    catch { setError(zh ? '结构化输出需要有效的 JSON。' : 'Enter valid JSON for structured output.'); return; }
    const modelList = lineValues(model);
    const spawnList = lineValues(spawns);
    if (spawnMode === 'custom' && !spawnList.length) {
      setError(zh ? '请至少填写一个可派生代理名称。' : 'Enter at least one child agent name.');
      return;
    }
    await save({
      name: name.trim(), description: description.trim(), systemPrompt: prompt,
      model: modelList.length ? modelList : undefined,
      thinkingLevel: effort || undefined,
      tools: toolsMode === 'custom' ? lineValues(tools) : undefined,
      spawns: spawnMode === 'all' ? '*' : spawnMode === 'custom' ? spawnList : undefined,
      autoloadSkills: skills.trim() ? lineValues(skills) : undefined,
      ...Object.fromEntries(Object.entries(toggles).map(([key, value]) => [key, value === '' ? undefined : value === 'true'])),
      ...Object.fromEntries(Object.entries(handoffs).map(([key, value]) => [key, value.trim() === '' ? undefined : value === 'true' ? true : value === 'false' ? false : value.trim()])),
      output: outputSchema,
    }, scope);
  };
  return <form className="managed-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <fieldset disabled={busy}>
      <div className="managed-columns">
        <label className="managed-field">{zh ? '代理名称' : 'Agent name'}<input required readOnly={editing} value={name} pattern={editing ? undefined : '[A-Za-z0-9][A-Za-z0-9_\\-]{0,63}'} onChange={event => setName(event.target.value)} /></label>
        {!editing && <label className="managed-field">{zh ? '作用范围' : 'Scope'}<Select label={zh ? '作用范围' : 'Scope'} value={scope} onChange={setScope} options={[{ value: 'project', label: zh ? '当前项目' : 'Project' }, { value: 'user', label: zh ? '用户' : 'User' }]} /></label>}
      </div>
      <label className="managed-field">{zh ? '描述' : 'Description'}<input required value={description} onChange={event => setDescription(event.target.value)} /></label>
      <label className="managed-field">{zh ? '系统提示词' : 'System prompt'}<textarea rows={6} value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
      <div className="managed-columns">
        <label className="managed-field">{zh ? '模型候选（优先顺序，每行一个）' : 'Models (in order, one per line)'}<textarea value={model} onChange={event => setModel(event.target.value)} rows={3} /></label>
        <label className="managed-field">{zh ? '思考程度' : 'Thinking effort'}<Select label={zh ? '思考程度' : 'Thinking effort'} value={effort} options={[{ value: '', label: inherited }, ...efforts.map(value => ({ value, label: value }))]} onChange={setEffort} /></label>
      </div>
      {models.length > 0 && <label className="managed-field">{zh ? '加入已配置模型' : 'Add a configured model'}<Select label={zh ? '加入已配置模型' : 'Add a configured model'} value="" options={[{ value: '', label: zh ? '选择模型' : 'Choose a model' }, ...models.filter(item => item.kind === 'chat').map(item => ({ value: String(item.value), label: `${item.name ?? item.id} / ${item.provider}` }))]} onChange={value => { if (value) setModel(previous => [...new Set([...lineValues(previous), value])].join('\n')); }} /></label>}
      <div className="managed-columns">
        <label className="managed-field">{zh ? '工具权限' : 'Tools'}<Select label={zh ? '工具权限' : 'Tools'} value={toolsMode} onChange={setToolsMode} options={[{ value: 'inherit', label: inherited }, { value: 'custom', label: zh ? '指定工具' : 'Choose tools' }]} /></label>
        <label className="managed-field">{zh ? '可派生代理' : 'Child agents'}<Select label={zh ? '可派生代理' : 'Child agents'} value={spawnMode} onChange={setSpawnMode} options={[{ value: 'inherit', label: inherited }, { value: 'all', label: zh ? '全部' : 'All' }, { value: 'custom', label: zh ? '指定代理' : 'Choose agents' }]} /></label>
      </div>
      {toolsMode === 'custom' && <label className="managed-field">{zh ? '工具名称（每行一个，留空表示不启用）' : 'Tool names (one per line, empty for none)'}<textarea rows={3} value={tools} onChange={event => setTools(event.target.value)} /></label>}
      {spawnMode === 'custom' && <label className="managed-field">{zh ? '代理名称（每行一个）' : 'Agent names (one per line)'}<textarea rows={3} value={spawns} onChange={event => setSpawns(event.target.value)} /></label>}
      <label className="managed-field">{zh ? '自动加载技能（每行一个）' : 'Skills to autoload (one per line)'}<textarea rows={2} value={skills} onChange={event => setSkills(event.target.value)} /></label>
      <details className="managed-detail">
        <summary>{zh ? '执行与输出' : 'Execution & output'}</summary>
        <div className="managed-columns">
          {tri.map(([key, cn, en]) => <label className="managed-field" key={key}>{zh ? cn : en}<Select label={zh ? cn : en} value={toggles[key]} onChange={value => setToggles({ ...toggles, [key]: value })} options={triOptions} /></label>)}
        </div>
        {modelSwitches.map(([key, label]) => <label className="managed-field" key={key}>{label}<input list={id} value={handoffs[key]} onChange={event => setHandoffs({ ...handoffs, [key]: event.target.value })} placeholder={zh ? '模型名称、true 或 false' : 'Model, true, or false'} /></label>)}
        <datalist id={id}><option value="true" /><option value="false" />{models.filter(item => item.kind === 'chat').map(item => <option key={item.value} value={item.value} />)}</datalist>
        <label className="managed-field">{zh ? '输出结构（JSON）' : 'Output schema (JSON)'}<textarea rows={4} value={output} onChange={event => setOutput(event.target.value)} /></label>
      </details>
    </fieldset>
    {error && <p className="settings-error" role="alert">{error}</p>}
    <div className="managed-actions">
      <button type="submit" className="secondary-button" disabled={busy || !name.trim() || !description.trim()}>{zh ? '保存代理' : 'Save agent'}</button>
      <button type="button" className="quiet-button" disabled={busy} onClick={cancel}>{zh ? '取消' : 'Cancel'}</button>
    </div>
  </form>;
}
