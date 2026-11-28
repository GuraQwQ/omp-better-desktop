import { useEffect, useRef, useState } from 'react';
import { request } from '../lib/bridge';
import { manage } from '../lib/management';
import { localizeError } from '../lib/i18n';
import type { Language } from '../lib/types';
import type { DesktopCommands } from '../lib/desktop-commands';

interface Props {
  language: Language;
  cwd: string;
  sessionId?: string;
  ensureSession?: () => Promise<string>;
  reconnectSession?: () => Promise<void>;
}
type Status = DesktopCommands['browse.status']['output'];
const extensionUrl = 'https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg';
const name = 'omp browse';

export default function BrowseSettings({ language, cwd, sessionId, ensureSession, reconnectSession }: Props) {
  const zh = language === 'zh';
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    if (!cwd) return;
    let active = true;
    void request('browse.status', { cwd, sessionId }).then(value => {
      if (active) setStatus(value);
    }).catch(error => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [cwd, sessionId]);
  const act = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError('');
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { running.current = false; setBusy(false); }
  };
  const refresh = async (id = sessionId) => setStatus(await request('browse.status', { cwd, sessionId: id }));
  const install = async (id = sessionId) => {
    const result = await request('community.install', { id: 'browse', format: 'mcp', cwd, sessionId: id });
    if (result.extensionError) setError(result.extensionError);
    return result.config;
  };
  const configure = (enabled: boolean) => void act(async () => {
    setCode('');
    setNeedsReconnect(false);
    const id = sessionId ?? await ensureSession?.();
    if (!id) return;
    try {
      if (enabled) {
        const config = await install(id);
        if (!config) throw Error(zh ? 'Browse 尚未安装完成，请重试。' : 'Browse installation did not finish. Try again.');
        const current = await request('browse.status', { cwd, sessionId: id });
        if (current.command) await manage(id, 'mcp', 'enable', { id: name, scope: 'user', expectedCommand: current.command });
        else await manage(id, 'mcp', 'install', { name, scope: 'user', config });
        setNeedsReconnect(true);
        const connected = await manage(id, 'mcp', 'reconnect', { id: name });
        setNeedsReconnect(connected.restartRequired === true);
      } else {
        const current = await request('browse.status', { cwd, sessionId: id });
        if (current.command) await manage(id, 'mcp', 'disable', { id: name, scope: 'user', expectedCommand: current.command });
      }
    } finally {
      await refresh(id);
    }
  });
  return <>
    <div className="setting-row">
      <div>
        <strong id="browse-label">{zh ? '优化浏览器自动化' : 'Optimize browser automation'}</strong>
        <small>{zh ? '为当前 OMP 配置安装并启用 omp browse，使用已安装的 Edge、Chrome 等浏览器。' : 'Install and enable omp browse for this OMP profile using your installed Edge, Chrome, or another Chromium browser.'}</small>
      </div>
      <input className="capture-switch" type="checkbox" role="switch" aria-labelledby="browse-label"
        checked={status?.enabled === true && status.installed} disabled={busy || !ensureSession || !status?.supported || status.conflict}
        onChange={event => configure(event.target.checked)} />
    </div>
    {(!ensureSession || status?.supported === false || status?.conflict) && <p className="advanced-note" role="status">{
      !ensureSession ? (zh ? '选择项目并安装 OMP 运行时后即可启用。' : 'Select a project and install the OMP runtime to enable Browse.') :
      status?.conflict ? (zh ? '此配置已有名为 omp browse 的 MCP 服务，请在 MCP 服务中管理。' : 'This profile already has an omp browse MCP server. Manage it under MCP servers.') :
      (zh ? '当前支持 Windows x64。' : 'Browse integration supports Windows x64.')
    }</p>}
    {status?.enabled && <div className="settings-note">
      {needsReconnect && reconnectSession && <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(async () => { await reconnectSession(); setNeedsReconnect(false); await refresh(); })}>{zh ? '重新连接以应用 Browse' : 'Reconnect to apply Browse'}</button>}
      <p role="status">{status.browser?.error || (status.browser?.connected ? (zh ? '浏览器扩展已连接' : 'Browser extension connected') : status.browser?.pairingState === 'paired-offline' ? (zh ? '浏览器扩展已配对。请打开原浏览器配置以恢复连接。' : 'Extension paired. Open the paired browser profile to reconnect.') : (zh ? '浏览器扩展未连接' : 'Browser extension disconnected'))}</p>
      {!status.browser?.connected && <p>{zh ? `有 Browse 扩展可直接复用。首次配对时，在扩展设置的「高级」中输入配对码，中继地址填写 localhost:${status.port}。` : `Reuse an existing Browse extension. For first-time pairing, enter the code in the extension's Advanced settings and set the relay address to localhost:${status.port}.`}</p>}
      {!status.browser?.connected && status.extensionPath && <p>{zh ? '本地安装可在浏览器的扩展管理页开启开发人员模式，然后选择「加载解压缩的扩展」并选中下载目录。' : 'To install locally, turn on Developer mode in the browser’s extensions page and select the downloaded folder under Load unpacked.'}</p>}
      <div className="settings-actions">
        <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(async () => { await request('system.open_url', { url: extensionUrl }); })}>{zh ? '打开浏览器扩展商店' : 'Open browser extension store'}</button>
        {status.extensionPath ? <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(async () => { await request('system.reveal_path', { path: status.extensionPath! }); })}>{zh ? '打开扩展目录' : 'Open extension folder'}</button> : <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(async () => { await install(); await refresh(); })}>{zh ? '下载浏览器扩展' : 'Download browser extension'}</button>}
        {!status.browser?.connected && <button type="button" className="quiet-button" disabled={busy || !status.installed} onClick={() => void act(async () => { setCode((await request('browse.pair', { cwd, sessionId })).code); await refresh(); })}>{zh ? '生成配对码' : 'Generate pairing code'}</button>}
        <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(() => refresh())}>{zh ? '刷新连接状态' : 'Refresh connection status'}</button>
      </div>
      {code && !status.browser?.connected && <p role="status"><code>{code}</code> {zh ? '十分钟内有效，可使用一次。' : 'Valid for ten minutes and one use.'}</p>}
    </div>}
    {busy && <p className="advanced-note" role="status">{zh ? '正在处理 Browse…' : 'Working on Browse…'}</p>}
    {error && <p className="settings-error" role="alert">{localizeError(error, language)}</p>}
  </>;
}
