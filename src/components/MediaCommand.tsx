import { useEffect, useRef, useState } from 'react';
import { onDesktopEvent, rpc } from '../lib/bridge';
import { localizeError } from '../lib/i18n';
import type { Language } from '../lib/types';

export function LiveVoice({ id, language }: { id: string; language: Language }) {
  const zh = language === 'zh';
  const [phase, setPhase] = useState('idle');
  const [muted, setMuted] = useState(false);
  const [levels, setLevels] = useState({ input: 0, output: 0 });
  const [transcript, setTranscript] = useState<{ key: string; role: string; text: string }[]>([]);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onDesktopEvent(({ sessionId, event }) => {
      if (sessionId !== id || disposed) return;
      if (event.type === 'live_phase') setPhase(event.phase);
      if (event.type === 'live_levels') setLevels({ input: event.input, output: event.output });
      if (event.type === 'live_transcript') {
        const row = { key: `${event.role}:${event.turn}`, role: event.role, text: event.text };
        setTranscript(rows => rows.some(item => item.key === row.key) ? rows.map(item => item.key === row.key ? row : item) : [...rows, row]);
      }
      if (event.type === 'live_end') {
        active.current = false; setPhase('idle'); setLevels({ input: 0, output: 0 });
        if (event.error) setError(voiceError(event.error));
      }
    }).then(stop => { if (disposed) stop(); else { unlisten = stop; setReady(true); } })
      .catch(failure => { if (!disposed) setError(localizeError(String(failure), language)); });
    return () => {
      disposed = true; alive.current = false; unlisten?.();
      if (active.current) { active.current = false; void rpc(id, 'live_stop').catch(() => {}); }
    };
  }, [id, language]);
  const voiceError = (text: string) => zh && text.includes('No Codex OAuth credential') ? '请先在模型提供商设置中登录 Codex，或配置实时语音服务。' : localizeError(text, language);
  const phases: Record<string, string> = { idle: '待连接', connecting: '正在连接', listening: '正在聆听', speaking: '正在说话', working: '正在处理', error: '连接失败', muted: '麦克风已静音', thinking: '正在处理', delegating: '正在委派', recording: '正在聆听', closed: '通话结束' };
  const toggle = async () => {
    setBusy(true); setError('');
    const starting = !active.current;
    if (starting) { active.current = true; setPhase('connecting'); setTranscript([]); setMuted(false); }
    try {
      if (starting) {
        await rpc(id, 'live_start');
        if (!alive.current) { await rpc(id, 'live_stop'); return; }
        if (active.current) setPhase(value => value === 'connecting' ? 'listening' : value);
      } else {
        await rpc(id, 'live_stop');
        active.current = false;
        setPhase('idle');
      }
    } catch (failure) {
      if (starting) { active.current = false; setPhase('idle'); }
      if (alive.current) setError(voiceError(String(failure)));
    } finally { if (alive.current) setBusy(false); }
  };
  return <div className="command-media">
    <p className="command-media-status" role="status">{zh ? phases[phase] ?? phase : phase}</p>
    {error && <p className="settings-error" role="alert">{error}</p>}
    {active.current && <div className="command-audio-levels">
      <label>{zh ? '麦克风' : 'Microphone'}<meter min={0} max={1} value={levels.input} /></label>
      <label>{zh ? '语音输出' : 'Voice output'}<meter min={0} max={1} value={levels.output} /></label>
    </div>}
    <div className="settings-actions"><button className="secondary-button" disabled={!ready || busy} onClick={() => void toggle()}>{active.current ? zh ? '结束通话' : 'End call' : zh ? '开始通话' : 'Start call'}</button>
      {active.current && <button className="quiet-button" disabled={busy} aria-pressed={muted} onClick={async () => {
        setBusy(true);
        try { const state = await rpc<{ muted: boolean }>(id, 'live_mute', { muted: !muted }); setMuted(state.muted); }
        catch (failure) { setError(localizeError(String(failure), language)); }
        finally { setBusy(false); }
      }}>{muted ? zh ? '取消静音' : 'Unmute' : zh ? '麦克风静音' : 'Mute microphone'}</button>}
    </div>
    {!!transcript.length && <div className="command-result">{transcript.map(row => <p key={row.key}><strong>{row.role === 'user' ? zh ? '你' : 'You' : 'OMP'}</strong> {row.text}</p>)}</div>}
  </div>;
}

export function ScreenRecording({ language, onRecordingChange }: { language: Language; onRecordingChange: (recording: boolean) => void }) {
  const zh = language === 'zh';
  const [status, setStatus] = useState<'idle' | 'starting' | 'recording' | 'finishing'>('idle');
  const [error, setError] = useState('');
  const [video, setVideo] = useState<{ url: string; name: string }>();
  const [started, setStarted] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const current = useRef<{ recorder: MediaRecorder; stream: MediaStream } | undefined>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const active = current.current;
      if (active?.recorder.state === 'recording') active.recorder.stop();
      active?.stream.getTracks().forEach(track => track.stop());
    };
  }, []);
  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); }, [video]);
  useEffect(() => {
    if (!started) return;
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [started]);
  const stop = () => {
    const active = current.current;
    if (active?.recorder.state === 'recording') { setStatus('finishing'); active.recorder.stop(); }
  };
  const start = async () => {
    onRecordingChange(true); setStatus('starting'); setError('');
    let stream: MediaStream | undefined;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder) throw Error(zh ? '当前 WebView 不支持系统屏幕录制。' : 'This WebView does not support screen recording.');
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 20, max: 30 } }, audio: false });
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
      const recorder = new MediaRecorder(stream);
      const parts: Blob[] = [];
      current.current = { recorder, stream };
      recorder.ondataavailable = ({ data }) => { if (data.size) parts.push(data); };
      recorder.onerror = () => setError(zh ? '录制中断。' : 'Recording was interrupted.');
      recorder.onstop = () => {
        stream?.getTracks().forEach(track => track.stop());
        current.current = undefined;
        if (!mounted.current) return;
        if (parts.length) setVideo({
          url: URL.createObjectURL(new Blob(parts, { type: recorder.mimeType })),
          name: recorder.mimeType.includes('mp4') ? 'OMP-recording.mp4' : 'OMP-recording.webm',
        });
        onRecordingChange(false); setStatus('idle'); setStarted(0);
      };
      stream.getVideoTracks()[0]?.addEventListener('ended', stop, { once: true });
      recorder.start(1000);
      setStarted(Date.now()); setSeconds(0); setStatus('recording');
    } catch (failure) {
      stream?.getTracks().forEach(track => track.stop());
      if (mounted.current) { onRecordingChange(false); setStatus('idle'); setError(localizeError(String(failure), language)); }
    }
  };
  return <div className="command-media">
    <p className="command-media-status" role="status">{status === 'recording' ? `${zh ? '正在录制' : 'Recording'} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : status === 'starting' ? zh ? '正在选择录制来源…' : 'Selecting capture source…' : zh ? '选择要录制的窗口或屏幕。' : 'Choose a window or screen to record.'}</p>
    {error && <p className="settings-error" role="alert">{error}</p>}
    <div className="settings-actions">{status === 'recording' ? <button className="secondary-button" onClick={stop}>{zh ? '停止录制' : 'Stop recording'}</button> : <button className="secondary-button" disabled={status !== 'idle'} onClick={() => void start()}>{zh ? '开始录制' : 'Start recording'}</button>}
      {video && <a className="quiet-button" href={video.url} download={video.name}>{zh ? '保存录像' : 'Save recording'}</a>}</div>
    {video && <video controls src={video.url} aria-label={zh ? '录像预览' : 'Recording preview'} />}
  </div>;
}
