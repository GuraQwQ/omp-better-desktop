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
  const configure = (enabled: boolean) => void act(async () => {
    setCode('');
    setNeedsReconnect(false);
    const id = sessionId ?? await ensureSession?.();
    if (!id) return;
    try {
      if (enabled) {
        const result = await request('community.install', { id: 'browse', format: 'mcp', cwd, sessionId: id });
        if (!result.config) throw Error(zh ? 'Browse 尚未安装完成，请重试。' : 'Browse installation did not finish. Try again.');
        await manage(id, 'mcp', 'install', { name: 'browse', scope: 'user', config: result.config });
        const connected = await manage(id, 'mcp', 'reconnect', { id: 'browse' });
        setNeedsReconnect(connected.restartRequired === true);
      } else {
        const current = await request('browse.status', { cwd, sessionId: id });
        if (current.command) await manage(id, 'mcp', 'disable', { id: 'browse', scope: 'user', expectedCommand: current.command });
      }
    } finally {
      setStatus(await request('browse.status', { cwd, sessionId: id }));
    }
  });
  return <>
    <div className="setting-row">
      <div>
        <strong id="browse-label">{zh ? '浏览器自动化（OpenCode Browse）' : 'Browser automation (OpenCode Browse)'}</strong>
        <small>{zh ? '为当前 OMP 配置启用浏览器工具。首次开启下载约 3 MiB，使用已安装的 Chromium 浏览器。' : 'Enable browser tools for the current OMP profile. The first setup downloads about 3 MiB and uses your installed Chromium browser.'}</small>
      </div>
      <input className="capture-switch" type="checkbox" role="switch" aria-labelledby="browse-label"
        checked={status?.enabled === true && status.installed} disabled={busy || !ensureSession || !status?.supported || status.conflict}
        onChange={event => configure(event.target.checked)} />
    </div>
    {(!ensureSession || status?.supported === false || status?.conflict) && <p className="advanced-note" role="status">{
      !ensureSession ? (zh ? '选择项目并安装 OMP 运行时后即可启用。' : 'Select a project and install the OMP runtime to enable Browse.') :
      status?.conflict ? (zh ? '此配置已有名为 browse 的 MCP 服务，请在 MCP 服务中管理。' : 'This profile already has a browse MCP server. Manage it under MCP servers.') :
      (zh ? '当前支持 Windows x64。' : 'Browse integration supports Windows x64.')
    }</p>}
    {status?.enabled && <div className="settings-note">
      {needsReconnect && reconnectSession && <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(async () => { await reconnectSession(); setNeedsReconnect(false); })}>{zh ? '重新连接以应用 Browse' : 'Reconnect to apply Browse'}</button>}
      <p>{zh ? '在 Chrome、Edge 或其他 Chromium 浏览器安装 Browse 扩展。打开扩展选项，在「高级」中输入下方配对码。中继地址填 localhost:19995。' : 'Install the Browse extension in Chrome, Edge, or another Chromium browser. Open its options, enter the code below under Advanced, and set the relay address to localhost:19995.'}</p>
      <div className="settings-actions">
        <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(async () => { await request('system.open_url', { url: extensionUrl }); })}>{zh ? '打开浏览器扩展商店' : 'Open browser extension store'}</button>
        <button type="button" className="quiet-button" disabled={busy || !status.installed} onClick={() => void act(async () => { setCode((await request('browse.pair', { cwd, sessionId })).code); })}>{zh ? '生成配对码' : 'Generate pairing code'}</button>
      </div>
      {code && <p role="status"><code>{code}</code> {zh ? '十分钟内有效，可使用一次。' : 'Valid for ten minutes and one use.'}</p>}
    </div>}
    {busy && <p className="advanced-note" role="status">{zh ? '正在处理 Browse…' : 'Working on Browse…'}</p>}
    {error && <p className="settings-error" role="alert">{localizeError(error, language)}</p>}
  </>;
}
