import { modelCatalog } from '../lib/model-catalog';
import { lazy, Suspense, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowUpRight, Check, Download, FolderOpen, LoaderCircle, RefreshCw } from 'lucide-react';
import { pickPath, request } from '../lib/bridge';
import { displayPath } from '../lib/display-path';
import { localizeError, type Copy } from '../lib/i18n';
import type { Bootstrap, CatalogEntry, Json, Preferences } from '../lib/types';
import { GeneralPreferences, AppearancePreferences } from './ApplicationPreferences';
import { shortcuts, shortcutValue } from '../lib/desktop-preferences';
import CustomProviders from '../components/CustomProviders';
import AdvancedSettings from './AdvancedSettings';
import './import-status.css';
import './omp-settings.css';
import SettingsPresets from '../components/SettingsPresets';

const OmpSettings = lazy(() => import('./OmpSettings'));
const MemorySettings = lazy(() => import('./MemorySettings'));
const InputMenuSettings = lazy(() => import('./InputMenuSettings'));
const GenerativeUISettings = lazy(() => import('./GenerativeUISettings'));
const ModelRoles = lazy(() => import('./ModelRoles'));
const ManagedResources = lazy(() => import('./ManagedResources'));
const LaunchSettings = lazy(() => import('./LaunchSettings'));
const ProviderAccounts = lazy(() => import('./ProviderAccounts'));
const ImportResources = lazy(() => import('./ImportResources'));
const managedTabs = ['mcp', 'skills', 'plugins', 'agents', 'ssh', 'resources'];

interface ImportResult { copied: number; skipped: number; completed: boolean; retryable: boolean; conflicts: string[] }

export default function Settings({ bootstrap, t, sessionId, cwd = '', ensureSession, reconnectSession, update, onError, initialTab = 'general', initialQuery = '', commands = [] }: { commands?: CatalogEntry[]; bootstrap: Bootstrap; t: Copy; sessionId?: string; cwd?: string; ensureSession?: () => Promise<string>; reconnectSession?: () => Promise<void>; update: Dispatch<SetStateAction<Bootstrap>>; onError: (error: unknown) => void; initialTab?: string; initialQuery?: string }) {
  const [tab, setTab] = useState(initialTab);
  const [working, setWorking] = useState('');
  const [notice, setNotice] = useState('');
  const [found, setFound] = useState<Json[]>([]);
  const [importResult, setImportResult] = useState<{ path: string; result: ImportResult } | null>(null);
  const [importDetails, setImportDetails] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const connect = useRef(ensureSession);
  const connectionPending = useRef(false);
  const autoConnect = useRef('');
  const preferenceQueue = useRef(Promise.resolve());
  connect.current = ensureSession;
  const canConnect = !!ensureSession;
  const perform = async (name: string, action: () => Promise<any>) => {
    setWorking(name); setNotice('');
    try { const result = await action(); setNotice(typeof result === 'string' ? result : t.done); return result; } catch (error) { onError(error); }
    finally { setWorking(''); }
  };
  const reconnect = async () => {
    if (!connect.current || connectionPending.current) return;
    connectionPending.current = true;
    setConnecting(true); setConnectionError('');
    try { await connect.current?.(); } catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return; setConnectionError(error instanceof Error ? error.message : String(error)); onError(error); }
    finally { connectionPending.current = false; setConnecting(false); }
  };
  const reload = async () => update(await request('bootstrap'));
  const preference = (patch: Partial<Preferences>) => {
    const saving = preferenceQueue.current.then(async () => {
      const preferences = await request('preferences.set', { patch });
      update(current => ({ ...current, preferences }));
      return preferences;
    });
    preferenceQueue.current = saving.then(() => {}, () => {});
    return saving;
  };
  useEffect(() => {
    if (!['providers', 'omp', 'models', 'memory', ...managedTabs].includes(tab)) return;
    const target = `${cwd}:${tab}`;
    if (!canConnect || sessionId || autoConnect.current === target) return;
    autoConnect.current = target;
    void reconnect();
  }, [tab, cwd, sessionId, canConnect]);
  const importFolder = (path: string) => {
    setImportResult(null); setImportDetails(false);
    return perform('import', async () => {
      const result = await request('data.import', { path });
      modelCatalog.invalidate();
      setImportResult({ path, result });
      await reload();
      return '';
    });
  };
  const language = bootstrap.preferences.language;
  const zh = language === 'zh';
  const navigation = [
    { group: 'OMP', tabs: [['omp', zh ? 'OMP 配置' : 'OMP settings'], ['models', zh ? '模型角色' : 'Model roles'], ['providers', t.providers]] },
    { group: zh ? '能力' : 'Capabilities', tabs: [['imports', zh ? '发现与导入' : 'Discover & import'], ['mcp', zh ? 'MCP 服务' : 'MCP servers'], ['skills', zh ? '技能' : 'Skills'], ['plugins', zh ? '插件与市场' : 'Plugins'], ['agents', zh ? '代理定义' : 'Agent definitions'], ['resources', zh ? '指令' : 'Instructions'], ['memory', zh ? '记忆' : 'Memory'], ['ssh', zh ? 'SSH 主机' : 'SSH hosts']] },
    { group: zh ? '应用' : 'Application', tabs: [['general', zh ? '通用' : 'General'], ['appearance', t.appearance], ['shortcuts', zh ? '快捷键' : 'Keyboard shortcuts'], ['inputMenus', zh ? '输入菜单' : 'Input menus'], ['generativeUI', zh ? '生成式UI' : 'Generative UI'], ['launch', zh ? '项目启动配置' : 'Project launch'], ['runtime', t.runtime], ['data', t.data], ['advanced', t.advanced]] },
  ];
  const connection = !canConnect ? <p>{t.selectProject}</p> : connecting || autoConnect.current !== `${cwd}:${tab}` ? <p role="status">{t.loading}</p> : <div>
    {connectionError && <p className="settings-error" role="alert">{localizeError(connectionError, language)}</p>}
    <button className="quiet-button" onClick={() => void reconnect()}><RefreshCw size={14} />{zh ? '重新连接设置' : 'Reconnect settings'}</button>
  </div>;
  return <div className="settings-page">
    <div className="settings-layout"><nav className="settings-nav" aria-label={t.settings}>{navigation.map(group => <div key={group.group}><small>{group.group}</small>{group.tabs.map(([id, label]) => <button key={id} aria-current={tab === id ? 'page' : undefined} className={tab === id ? 'active' : ''} onClick={() => { setNotice(''); setTab(id); }}>{label}</button>)}</div>)}</nav>
      <section className="settings-content" key={tab}><Suspense fallback={<p role="status">{t.loading}</p>}>
        {tab === 'shortcuts' && <><h2>{zh ? '快捷键' : 'Keyboard shortcuts'}</h2><p>{zh ? '点击输入框后按下组合键。Mod 对应 Ctrl 或 Command，清空可停用。' : 'Focus an input and press a key combination. Mod means Ctrl or Command; clear to disable.'}</p>{Object.entries(shortcuts).map(([key, shortcut]) => <div className="setting-row" key={key}><label htmlFor={`shortcut-${key}`}>{zh ? shortcut.label : shortcut.enLabel}</label><input id={`shortcut-${key}`} aria-label={zh ? shortcut.label : shortcut.enLabel} value={shortcutValue(key as keyof typeof shortcuts, bootstrap.preferences.shortcuts)} onChange={event => void preference({ shortcuts: { ...bootstrap.preferences.shortcuts, [key]: event.target.value } }).catch(onError)} onKeyDown={event => { if (event.key === 'Tab') return; event.preventDefault(); if (['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return; const value = event.key === 'Backspace' || event.key === 'Delete' ? '' : [...(event.ctrlKey || event.metaKey ? ['Mod'] : []), ...(event.altKey ? ['Alt'] : []), ...(event.shiftKey ? ['Shift'] : []), event.key.length === 1 ? event.key.toUpperCase() : event.key].join('+'); const values = { ...bootstrap.preferences.shortcuts, [key]: value }; if (value && Object.keys(shortcuts).some(id => id !== key && shortcutValue(id as keyof typeof shortcuts, values).toLowerCase() === value.toLowerCase())) { onError(zh ? '该组合键已用于其他操作。' : 'This shortcut is already assigned.'); return; } void preference({ shortcuts: values }).catch(onError); }} /></div>)}<button className="quiet-button" onClick={() => void preference({ shortcuts: {} }).catch(onError)}>{zh ? '恢复默认' : 'Restore defaults'}</button></>}
        {tab === 'inputMenus' && <InputMenuSettings key={cwd} commands={commands} sessionId={sessionId} ensureSession={ensureSession} initial={bootstrap.preferences.inputMenus} language={language} save={inputMenus => preference({ inputMenus })} />}
        {tab === 'memory' && (sessionId ? <MemorySettings sessionId={sessionId} language={language} initialAction={initialTab === 'memory' ? initialQuery : ''} reconnect={reconnectSession} /> : connection)}
        {tab === 'generativeUI' && <GenerativeUISettings language={language} configuration={bootstrap.preferences.generativeUI} onChange={configuration => preference({ generativeUI: configuration }).then(() => {})} />}
        {tab === 'advanced' && <AdvancedSettings language={language} preferences={bootstrap.preferences} change={patch => void preference(patch).catch(onError)} cwd={cwd} sessionId={sessionId} ensureSession={ensureSession} reconnectSession={reconnectSession} />}
        {tab === 'general' && <><SettingsPresets preferences={bootstrap.preferences} sessionId={sessionId} ensureSession={ensureSession} changePreferences={preference} /><GeneralPreferences bootstrap={bootstrap} t={t} change={patch => void preference(patch).catch(onError)} /></>}
        {tab === 'appearance' && <AppearancePreferences bootstrap={bootstrap} t={t} change={patch => void preference(patch).catch(onError)} />}
        {tab === 'runtime' && <><h2>{t.runtime}</h2><div className="runtime-status"><span className={`status-dot ${bootstrap.runtime ? 'connected' : ''}`} /><strong>{bootstrap.runtime ? `${t.installed} / OMP ${bootstrap.runtime.version}` : t.notInstalled}</strong></div><p>{t.installText}</p>{bootstrap.runtime && <code className="path-value">{displayPath(bootstrap.runtime.path)}</code>}{bootstrap.runtime && <div className="settings-actions"><button className="quiet-button" disabled={!!working} onClick={() => perform('install', async () => { const path = await pickPath(true); if (!path) return ''; await request('runtime.install', { path }); await reload(); })}><Download size={15} />{t.choosePackage}</button><button className="quiet-button" disabled={!!working || !bootstrap.runtime} onClick={() => perform('rollback', async () => { await request('runtime.rollback'); await reload(); })}>{t.rollback}</button></div>}<div className="setting-row"><strong>{t.clean}</strong><button className="quiet-button" disabled={!!working} onClick={() => perform('clean', () => request('runtime.clean'))}>{t.clean}</button></div></>}
        {tab === 'data' && <><h2>{t.data}</h2><p>{t.setupDescription}</p><div className="settings-actions"><button className="secondary-button" disabled={!!working} onClick={() => perform('discover', async () => { setFound(await request('data.discover')); })}><RefreshCw size={14} />{t.discover}</button><button className="quiet-button" disabled={!!working} onClick={async () => { try { const path = await pickPath(); if (path) await importFolder(path); } catch (e) { onError(e); } }}><FolderOpen size={14} />{t.importFolder}</button></div>{found.map(source => <div className="source-row" key={source.path}><div><code>{displayPath(source.path)}</code><small>{source.sessionCount ?? 0} {t.history.toLowerCase()}</small></div><button className="secondary-button" disabled={!!working} onClick={() => importFolder(source.path)}>{t.importData}</button></div>)}{importResult && <section className={`import-status${importResult.result.completed ? ' is-complete' : ''}`} aria-label={t.importData} role="status">
          <strong>{importResult.result.completed ? t.importComplete : t.importIncomplete}</strong>
          <p>{t.importCopied} {importResult.result.copied} / {t.importSkipped} {importResult.result.skipped}</p>
          {!importResult.result.completed && <p>{importResult.result.conflicts.length ? t.importConflictHint : t.importChanging}</p>}
          {importResult.result.conflicts.length > 0 && <details onToggle={event => setImportDetails(event.currentTarget.open)}><summary>{t.importConflicts} / {importResult.result.conflicts.length}</summary>{importDetails && <pre>{importResult.result.conflicts.map(displayPath).join('\n')}</pre>}</details>}
          {importResult.result.retryable && <button className="quiet-button" disabled={!!working} onClick={() => void importFolder(importResult.path)}><RefreshCw size={14} />{t.importRetry}</button>}
        </section>}<h3>{t.takeover}</h3><p>{t.takeoverText}</p><div className="settings-actions"><button className="secondary-button" disabled={!!working || !bootstrap.runtime} onClick={() => perform('takeover', () => request('data.takeover', { enabled: true }))}>{t.takeover}<ArrowUpRight size={14} /></button><button className="quiet-button" disabled={!!working} onClick={() => perform('restore', () => request('data.takeover', { enabled: false }))}>{t.restoreCli}</button></div></>}
        {tab === 'providers' && <><h2>{t.providers}</h2><CustomProviders bootstrap={bootstrap} t={t} cwd={cwd} sessionId={sessionId} ensureSession={ensureSession} />{sessionId ? <ProviderAccounts key={sessionId} sessionId={sessionId} language={language} t={t} onError={onError} /> : connection}</>}
        {tab === 'omp' && (sessionId ? <OmpSettings key={sessionId} sessionId={sessionId} language={language} initialQuery={initialQuery} /> : connection)}
        {tab === 'models' && (sessionId ? <ModelRoles key={sessionId} sessionId={sessionId} language={language} /> : connection)}
        {managedTabs.includes(tab) && <>{['skills', 'mcp'].includes(tab) && <div className="settings-import-entry"><button className="quiet-button" onClick={() => setTab('imports')}>{zh ? '发现与导入' : 'Discover & import'}</button></div>}{sessionId ? <ManagedResources resource={tab} initialQuery={tab === initialTab ? initialQuery : undefined} sessionId={sessionId} cwd={cwd} language={language} onError={onError} reconnectSession={reconnectSession} /> : connection}</>}
        {tab === 'imports' && (ensureSession ? <ImportResources language={language} cwd={cwd} ensureSession={ensureSession} reconnect={reconnectSession} /> : <p>{t.selectProject}</p>)}
        {tab === 'launch' && (cwd ? <LaunchSettings key={cwd} cwd={cwd} language={language} reconnect={reconnectSession} /> : <p>{t.selectProject}</p>)}
        {working && <div className="inline-progress" role="status"><LoaderCircle className="spin" size={15} />{t.loading}</div>}{notice && <div className="inline-success" role="status"><Check size={15} />{notice}</div>}
      </Suspense></section>
    </div>
  </div>;
}
