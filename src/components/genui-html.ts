import { convertFileSrc } from '@tauri-apps/api/core';
import { native, request } from '../lib/bridge';
import type { GenUIConfiguration } from '../lib/genui-config';
import { genUIMathDelimiters, hasGenUIMath, type GenUIKind } from '../lib/genui';
import choiceControls from './choice-controls.css?inline';
import enhancements from './genui-enhancements.css?inline';
import { genUIMediaUrl, type GenUIMedia } from '../lib/genui-media';
import type { Language } from '../lib/types';

export const GENUI_THEME_NAMES = [
  'surface', 'surface-subtle', 'text', 'muted', 'border', 'accent', 'accent-soft', 'on-accent', 'success', 'warning', 'danger', 'radius', 'font-mono',
] as const;

export const GENUI_INDEPENDENT_THEME: Record<string, string> = {
  surface: '#fff',
  'surface-subtle': '#f6f7f9',
  text: '#242424',
  muted: '#666',
  border: '#ddd',
  accent: '#245fae',
  'accent-soft': 'rgba(36, 95, 174, 0.12)',
  'on-accent': '#fff',
  success: '#28764c',
  warning: '#a3620d',
  danger: '#b12e35',
  radius: '8px',
  'font-mono': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  scheme: 'light',
  motion: 'rich',
};

export function genUITheme(element: Element): Record<string, string> {
  const computed = getComputedStyle(element);
  return {
    ...Object.fromEntries(GENUI_THEME_NAMES.map(name => [name, computed.getPropertyValue(`--genui-${name}`).trim()])),
    scheme: computed.colorScheme,
    motion: document.documentElement.dataset.motion ?? 'rich',
    'motion-fast': computed.getPropertyValue('--motion-fast').trim(),
    'ease-enter': computed.getPropertyValue('--ease-enter').trim(),
  };
}

export function initialGenUITheme(followTheme: boolean): Record<string, string> {
  if (!followTheme) return { ...GENUI_INDEPENDENT_THEME, motion: document.documentElement.dataset.motion ?? 'rich' };
  const computed = getComputedStyle(document.documentElement);
  const pick = (...vars: string[]) => vars.map(name => computed.getPropertyValue(name).trim()).find(Boolean) ?? '';
  return {
    surface: pick('--genui-surface', '--surface-raised', '--surface'),
    'surface-subtle': pick('--genui-surface-subtle', '--surface', '--surface-raised'),
    text: pick('--genui-text', '--text'),
    muted: pick('--genui-muted', '--muted'),
    border: pick('--genui-border', '--line'),
    accent: pick('--genui-accent', '--accent'),
    'accent-soft': pick('--genui-accent-soft', '--accent-soft') || 'color-mix(in srgb, var(--genui-accent) 14%, transparent)',
    'on-accent': pick('--genui-on-accent', '--on-accent'),
    success: pick('--genui-success', '--success'),
    warning: pick('--genui-warning', '--warning', '--accent'),
    danger: pick('--genui-danger', '--danger'),
    radius: pick('--genui-radius', '--radius-control') || '8px',
    'font-mono': pick('--genui-font-mono', '--font-mono') || 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    scheme: computed.colorScheme,
    motion: document.documentElement.dataset.motion ?? 'rich',
    'motion-fast': computed.getPropertyValue('--motion-fast').trim(),
    'ease-enter': computed.getPropertyValue('--ease-enter').trim(),
  };
}

export type GenUIKatexAsset = { src?: string; inline?: string };
let katexAssetPromise: Promise<GenUIKatexAsset> | undefined;
export function ensureGenUIKatexAsset(): Promise<GenUIKatexAsset> {
  return katexAssetPromise ??= Promise.all([
    import('katex/dist/katex.min.js?raw'),
    import('katex/dist/contrib/auto-render.min.js?raw'),
  ]).then(async ([runtime, autoRender]) => {
    const body = `${runtime.default}\n${autoRender.default}`;
    if (!native) return { inline: body };
    await request('genui.asset', { name: 'katex.js', contentType: 'text/javascript; charset=utf-8', body });
    return { src: convertFileSrc('asset-katex.js', 'genui') };
  }).catch(error => {
    katexAssetPromise = undefined;
    throw error;
  });
}

export function summarizeGenUIStream(source: string, kind: GenUIKind, vector: boolean, language: Language) {
  const zh = language === 'zh';
  const lines = source ? source.split('\n').length : 0;
  if (vector) {
    const shapes = (source.match(/<(?:path|rect|circle|ellipse|line|polygon|polyline|text)\b/gi) ?? []).length;
    return zh
      ? `正在生成 SVG 矢量图 · 已接收 ${lines} 行${shapes ? `，${shapes} 个图元` : ''}`
      : `Generating SVG drawing · ${lines} lines${shapes ? `, ${shapes} elements` : ''}`;
  }
  if (kind === 'html') {
    const parts: string[] = [];
    if (/<style\b/i.test(source)) parts.push(zh ? '样式' : 'styles');
    if (/<(?:div|section|main|table|form|canvas|svg)\b/i.test(source)) parts.push(zh ? '结构' : 'layout');
    if (/<script\b/i.test(source)) parts.push(zh ? '交互脚本' : 'script');
    return zh
      ? `正在生成 HTML 界面 · 已接收 ${lines} 行${parts.length ? `（${parts.join(' / ')}）` : ''}`
      : `Generating HTML interface · ${lines} lines${parts.length ? ` (${parts.join(' / ')})` : ''}`;
  }
  const components = [...new Set([...source.matchAll(/\b([A-Z][A-Za-z0-9]+)\s*\(/g)].map(m => m[1]))].slice(0, 5);
  return zh
    ? `正在生成交互界面 · 已接收 ${lines} 行${components.length ? `（${components.join('、')}）` : ''}`
    : `Generating interface · ${lines} lines${components.length ? ` (${components.join(', ')})` : ''}`;
}

export function buildStandaloneGenUIExport(
  source: string,
  kind: GenUIKind,
  vector: boolean,
  theme: Record<string, string>,
  renderedMarkup?: string,
) {
  if (vector) {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg.localName === 'svg' && !svg.querySelector('parsererror')) {
      if (!svg.hasAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      return { extension: 'svg' as const, content: svg.outerHTML };
    }
    return { extension: 'svg' as const, content: source };
  }
  const themeVars = Object.entries(theme)
    .filter(([, value]) => value)
    .map(([name, value]) => `--genui-${name}:${value};`)
    .join('');
  const baseCss = `:root{${themeVars}color-scheme:var(--genui-scheme,light)}*{box-sizing:border-box}html,body{margin:0;font:13px/1.6 system-ui;background:var(--genui-surface,#fff);color:var(--genui-text,#242424)}body{padding:20px;max-width:980px;margin-inline:auto}code,pre{font-family:var(--genui-font-mono,monospace)}`;
  if (kind === 'html') {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    doc.querySelectorAll('meta[http-equiv],base,iframe,object,embed').forEach(node => node.remove());
    const style = doc.createElement('style');
    style.textContent = baseCss;
    doc.head.prepend(style);
    const meta = doc.createElement('meta');
    meta.setAttribute('charset', 'utf-8');
    doc.head.prepend(meta);
    return { extension: 'html' as const, content: '<!DOCTYPE html>' + doc.documentElement.outerHTML };
  }
  const body = renderedMarkup || `<pre><code>${source.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</code></pre>`;
  return {
    extension: 'html' as const,
    content: `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Generated UI Export</title><style>${baseCss}</style></head><body>${body}</body></html>`,
  };
}

export function genUIHtmlDocument(
  source: string,
  config: GenUIConfiguration,
  channel: string,
  state: Record<string, unknown>,
  theme: Record<string, string>,
  complete: boolean,
  media: GenUIMedia[] = [],
  katex?: GenUIKatexAsset,
) {
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const csp = doc.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src https: http: data: genui:; media-src https: http: data: genui:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  doc.querySelectorAll('meta[http-equiv],base,iframe,object,embed,link').forEach(node => node.remove());
  doc.querySelectorAll('*').forEach(element => { for (const attribute of [...element.attributes]) if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name); });
  if (!config.features.state || !complete) doc.querySelectorAll('input,select,textarea').forEach(element => element.setAttribute('disabled', ''));
  for (const script of doc.querySelectorAll('script')) {
    if (!config.features.scripts || !complete || script.src || script.type === 'importmap') script.remove();
    else script.setAttribute('nonce', nonce);
  }
  doc.head.prepend(csp);
  const referrer = doc.createElement('meta');
  referrer.name = 'referrer'; referrer.content = 'no-referrer';
  doc.head.insertBefore(referrer, csp.nextSibling);
  for (const element of doc.querySelectorAll('img[src],video[src],video[poster],video source[src]')) {
    for (const name of ['src', 'poster']) {
      const value = element.getAttribute(name);
      if (!value?.startsWith('omp-media:')) continue;
      const url = genUIMediaUrl(value, name === 'poster' || element.matches('img') ? 'image' : 'video', media);
      if (url) element.setAttribute(name, url); else element.removeAttribute(name);
      if (element.matches('img')) element.removeAttribute('srcset');
    }
  }
  const mediaMap: Record<string, string> = {};
  for (const item of media) {
    const url = genUIMediaUrl(`omp-media:${item.id}`, item.kind, media);
    if (url) mediaMap[`omp-media:${item.id}`] = url;
  }
  const styles = doc.createElement('style');
  // 基础重置一律放在模型 <style> 之前并用 :where 降权，避免覆盖模型自定义样式。
  styles.textContent = `:root{${Object.entries(theme).map(([name, value]) => `--genui-${name}:${value};`).join('')}color-scheme:var(--genui-scheme,light);--surface:var(--genui-surface);--surface-raised:var(--genui-surface);--text:var(--genui-text);--line:var(--genui-border);--accent:var(--genui-accent);--on-accent:var(--genui-on-accent);--accent-soft:var(--genui-accent-soft,color-mix(in srgb,var(--genui-accent) 16%,transparent));--focus-ring:0 0 0 2px var(--genui-accent);--motion-fast:var(--genui-motion-fast,140ms);--ease-enter:var(--genui-ease-enter,cubic-bezier(.16,1,.3,1))}:where(*){box-sizing:border-box}:where(html,body){margin:0;height:auto;min-height:1px;font:13px/1.6 system-ui;background:${config.features.showFrame ? 'var(--genui-surface)' : 'transparent'};color:var(--genui-text)}:where(body){padding:${config.features.showFrame ? '16px' : '0'};overflow-wrap:anywhere}:where(code,pre){font-family:var(--genui-font-mono,monospace)}:where(input,textarea,select,button){font:inherit;color:inherit;background:var(--genui-surface);border:1px solid var(--genui-border);border-radius:var(--genui-radius,6px);padding:8px}:where(a){color:var(--genui-accent)}:where(img){cursor:zoom-in}:where(img,video,svg){max-width:100%}:where(pre){overflow:auto}:where(button){cursor:pointer;padding:8px 12px}${choiceControls}`;
  doc.head.insertBefore(styles, referrer.nextSibling);
  doc.documentElement.dataset.motion = theme.motion ?? 'rich';
  if (config.features.visualEnhancements) {
    doc.body.classList.add('omp-ui-enhanced');
    const effectStyles = doc.createElement('style');
    effectStyles.textContent = enhancements;
    doc.head.insertBefore(effectStyles, styles.nextSibling);
  }
  if (katex && hasGenUIMath(source, true)) {
    if (katex.src) {
      const runtime = doc.createElement('script');
      runtime.setAttribute('nonce', nonce);
      runtime.src = katex.src;
      doc.head.append(runtime);
    } else if (katex.inline) {
      const runtime = doc.createElement('script');
      runtime.setAttribute('nonce', nonce);
      runtime.textContent = katex.inline;
      doc.head.append(runtime);
    }
    const mathInit = doc.createElement('script');
    mathInit.setAttribute('nonce', nonce);
    mathInit.textContent = `;addEventListener('DOMContentLoaded',()=>{
      if(typeof renderMathInElement!=='function')return;
      const options={delimiters:${JSON.stringify(genUIMathDelimiters)},output:'mathml',trust:false,ignoredClasses:['katex','katex-display'],errorCallback:()=>{}};
      const skip=el=>{const t=el.textContent||'';if(!t.includes('$')&&!t.includes('\\\\(')&&!t.includes('\\\\['))return true;if(/(?:\\$\\$|\\\\\\(|\\\\\\[)/.test(t))return false;for(const m of t.matchAll(/(?<!\\\\)\\$(?!\\$)((?:\\\\.|[^$\\n])+?)\\$/g)){const r=m[0],i=m[1],a=t[(m.index||0)+r.length]||'';if(/^\\$\\d/.test(r)&&/\\d/.test(a)&&!/[\\\\=^_]/.test(i))continue;if(i.startsWith('{')&&!/[\\\\=^_]/.test(i))continue;return false;}return true;};
      const pending=new Set();let scheduled=0;
      const flush=()=>{scheduled=0;observer.disconnect();try{for(const node of pending){if(node.isConnected&&!skip(node))renderMathInElement(node,options);}pending.clear();}finally{observer.observe(document.body,{childList:true,characterData:true,subtree:true});}};
      const queue=node=>{const el=node.nodeType===1?node:node.parentElement;if(!el||el.closest('.katex,.katex-display,script,style,code,pre'))return;pending.add(el);if(!scheduled)scheduled=requestAnimationFrame(flush);};
      const observer=new MutationObserver(list=>{for(const m of list){if(m.type==='characterData')queue(m.target);else for(const n of m.addedNodes)queue(n);}});
      if(!skip(document.body)){try{renderMathInElement(document.body,options);}catch{}}
      observer.observe(document.body,{childList:true,characterData:true,subtree:true});
    });`;
    doc.head.append(mathInit);
  }
  const bridge = doc.createElement('script');
  bridge.setAttribute('nonce', nonce);
  bridge.textContent = `(() => {
    const channel=${JSON.stringify(channel)}, pending=new Map(), mediaMap=${JSON.stringify(mediaMap).replaceAll('<', '\\u003c')}, touched=new Set(), consoleErrors=[];
    let state=${JSON.stringify(config.features.state ? state : {}).replaceAll('<', '\\u003c')}, sequence=0, lastHeight=0;
    const emit=(type,fields={})=>parent.postMessage({channel,type,...fields},'*');
    const origError=console.error;
    console.error=(...args)=>{try{const text=args.map(v=>typeof v==='string'?v:v instanceof Error?v.message:JSON.stringify(v)).join(' ').slice(0,220);if(text&&consoleErrors.length<8&&!consoleErrors.includes(text))consoleErrors.push(text);}catch{}return origError.apply(console,args);};
    window.ompUI={
      getState:()=>structuredClone(state),
      setState:(value)=>{if(!${config.features.state})return;if(value&&typeof value==='object'&&!Array.isArray(value)){state={...state,...value};emit('state',{state});}},
      sendMessage:(text,context)=>{if(!${config.features.actions}||typeof text!=='string')return;emit('action',{text,context});},
      mediaUrl:(ref)=>typeof ref==='string'?mediaMap[ref]:undefined,
      call:(capability,args={})=>new Promise((resolve,reject)=>{if(!${config.features.hostCalls})return reject(Error('宿主能力已关闭'));const id=String(++sequence);const timeout=setTimeout(()=>{pending.delete(id);reject(Error('宿主调用超时，可重试'));},30000);pending.set(id,{resolve,reject,timeout});emit('call',{id,capability,args});})
    };
    addEventListener('message',event=>{if(event.source!==parent||event.data?.channel!==channel)return;const message=event.data;if(message.type==='result'){const call=pending.get(message.id);if(call){clearTimeout(call.timeout);pending.delete(message.id);message.error?call.reject(Error(message.error)):call.resolve(message.value);}}else if(message.type==='theme'){for(const [name,value]of Object.entries(message.theme))document.documentElement.style.setProperty('--genui-'+name,value);document.documentElement.dataset.motion=message.theme.motion??'rich';}else if(message.type==='verify')verify();});
    addEventListener('error',event=>emit('error',{error:event.message}));addEventListener('unhandledrejection',event=>emit('error',{error:String(event.reason)}));
    function checkboxCount(name){let n=0;document.querySelectorAll('input[type="checkbox"][name]').forEach(el=>{if(el.name===name)n++;});return n;}
    function fields(){
      if(!${config.features.state})return;
      document.querySelectorAll('input[name],select[name],textarea[name]').forEach(field=>{
        if(field.type==='file'||touched.has(field.name)||!Object.hasOwn(state,field.name))return;
        const val=state[field.name];
        if(field.type==='checkbox'){
          if(checkboxCount(field.name)>1)field.checked=Array.isArray(val)&&val.includes(field.value);
          else field.checked=!!val;
        }else if(field.type==='radio'){
          field.checked=String(val??'')===field.value;
        }else if(field.tagName==='SELECT'&&field.multiple){
          const selected=Array.isArray(val)?val.map(String):[];
          for(const opt of field.options)opt.selected=selected.includes(opt.value);
        }else{
          field.value=String(val??'');
        }
      });
    }
    function recordField(event){
      if(!${config.features.state})return;
      const field=event.target;
      if(!field||!field.name||field.type==='file'||!field.matches?.('input,select,textarea'))return;
      touched.add(field.name);
      if(field.type==='checkbox'){
        if(checkboxCount(field.name)>1){
          const checked=[];
          document.querySelectorAll('input[type="checkbox"][name]').forEach(el=>{if(el.name===field.name&&el.checked)checked.push(el.value);});
          state[field.name]=checked;
        }else state[field.name]=field.checked;
      }else if(field.type==='radio'){
        if(field.checked)state[field.name]=field.value;
      }else if(field.tagName==='SELECT'&&field.multiple){
        state[field.name]=Array.from(field.selectedOptions,opt=>opt.value);
      }else{
        state[field.name]=field.value;
      }
      emit('state',{state});
    }
    document.addEventListener('input',recordField);
    document.addEventListener('change',recordField);
    document.addEventListener('click',event=>{const image=event.target.closest?.('img');if(image){event.preventDefault();event.stopPropagation();emit('image',{src:image.currentSrc||image.src,alt:image.alt});return;}const link=event.target.closest?.('a[href]');if(link){event.preventDefault();emit('open',{url:link.href,x:event.clientX,y:event.clientY});}});
    document.addEventListener('submit',event=>event.preventDefault());
    document.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&event.target.matches?.('img')){event.preventDefault();event.target.click();}});
    const measure=()=>{
      const body=document.body;
      if(!body)return 120;
      if(!body.children.length)return Math.ceil(body.scrollHeight||120);
      let bottom=0;
      for(const el of body.children){
        const r=el.getBoundingClientRect();
        if(r.height>0||r.width>0){
          const margin=parseFloat(getComputedStyle(el).marginBottom)||0;
          bottom=Math.max(bottom,r.bottom+margin);
        }
      }
      const pad=parseFloat(getComputedStyle(body).paddingBottom)||0;
      const content=bottom?Math.ceil(bottom+pad):0;
      return Math.max(1,content||Math.ceil(body.offsetHeight||120));
    };
    const resize=()=>{const next=measure();if(Math.abs(next-lastHeight)>=1){lastHeight=next;emit('height',{height:next});}};
    function verify(){
      const issues=[];
      if(!document.body.textContent.trim()&&!document.querySelector('img,svg,canvas,input,button,video'))issues.push('界面为空');
      if(document.body.scrollWidth>innerWidth+2)issues.push('内容横向溢出');
      document.querySelectorAll('input,select,textarea').forEach(field=>{if(!field.checkValidity())issues.push((field.name||field.type)+' 的输入无效');});
      let brokenImg=0;document.querySelectorAll('img').forEach(img=>{if(img.complete&&img.naturalWidth===0)brokenImg++;});
      if(brokenImg)issues.push('存在 '+brokenImg+' 张图片加载失败');
      let brokenVideo=0;document.querySelectorAll('video').forEach(v=>{if(v.error)brokenVideo++;});
      if(brokenVideo)issues.push('存在 '+brokenVideo+' 个视频加载失败');
      let zeroSvg=0;document.querySelectorAll('svg').forEach(s=>{const r=s.getBoundingClientRect();if((r.width===0||r.height===0)&&!s.closest('[hidden]'))zeroSvg++;});
      if(zeroSvg)issues.push('存在 '+zeroSvg+' 个尺寸为空的 SVG');
      let clipped=0;document.querySelectorAll('button,a,[role="tab"]').forEach(el=>{if(el.clientWidth>0&&el.scrollWidth>el.clientWidth+4&&getComputedStyle(el).overflowX==='hidden')clipped++;});
      if(clipped)issues.push('存在 '+clipped+' 个交互控件文字被截断');
      for(const err of consoleErrors)issues.push('控制台错误：'+err);
      emit('verified',{issues});
    }
    addEventListener('DOMContentLoaded',()=>{
      document.querySelectorAll('img').forEach(image=>{image.tabIndex=0;image.setAttribute('role','button');});
      fields();queueMicrotask(fields);setTimeout(fields,0);
      resize();
      new ResizeObserver(resize).observe(document.body);
      new MutationObserver(()=>{document.querySelectorAll('img:not([tabindex])').forEach(image=>{image.tabIndex=0;image.setAttribute('role','button');});resize();}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','style','class']});
      emit('ready');
      ${config.features.verify && complete ? 'requestAnimationFrame(()=>requestAnimationFrame(verify));' : ''}
    });
  })();`;
  doc.head.insertBefore(bridge, referrer.nextSibling);
  const html = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
  return { html, csp: csp.content, url: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` };
}
