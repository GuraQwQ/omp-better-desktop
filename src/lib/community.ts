import { listen } from '@tauri-apps/api/event';
import { request } from './bridge';
import { manage } from './management';

export type CommunityFormat = 'skill' | 'plugin' | 'mcp' | 'marketplace';
export type InstallStage = 'preparing' | 'downloading' | 'installing' | 'downloading_and_installing' | 'registering' | 'connecting' | 'refreshing';
export interface CommunityEntry {
  id: 'ponytail' | 'grill-me' | 'codegraph' | 'claude-plugins-official' | 'mattpocock';
  name: string;
  repository: string;
  formats: CommunityFormat[];
  description: [string, string];
  pluginHint?: [string, string];
}
export const communityEntries: CommunityEntry[] = [
  { id: 'ponytail', name: 'Ponytail', repository: 'https://github.com/DietrichGebert/ponytail', formats: ['plugin'], description: ['用最小完整改动解决问题，插件持续应用工作原则。', 'Solve the whole problem with the smallest change; the plugin keeps its working principles active.'] },
  { id: 'grill-me', name: 'grill-me', repository: 'https://github.com/mattpocock/skills', formats: ['skill', 'plugin'], description: ['通过逐步访谈澄清目标与约束，安装实际技能 grilling。', 'Clarify goals and constraints through an interview. Installs the grilling skill.'], pluginHint: ['插件格式安装 Matt Pocock 官方技能套件。', 'The plugin format installs the official Matt Pocock skills collection.'] },
  { id: 'codegraph', name: 'CodeGraph', repository: 'https://github.com/colbymchenry/codegraph', formats: ['mcp'], description: ['通过代码关系图定位符号与调用链。安装后在项目中创建索引。', 'Find symbols and call paths through a code graph. Create an index in your project after installation.'] },
  { id: 'claude-plugins-official', name: 'Claude Code Plugins', repository: 'https://github.com/anthropics/claude-plugins-official', formats: ['marketplace'], description: ['Anthropic 官方插件目录。各插件对 OMP 的支持以其说明为准。', 'Anthropic’s official plugin catalog. Check individual plugins for OMP support.'] },
  { id: 'mattpocock', name: 'Matt Pocock Skills', repository: 'https://github.com/mattpocock/skills', formats: ['marketplace'], description: ['包含需求访谈、代码审查与测试驱动开发等技能。', 'Includes skills for requirements interviews, code review, and test-driven development.'] },
];

export async function installCommunity(entry: CommunityEntry, format: CommunityFormat, sessionId: string, cwd: string, progress: (stage: InstallStage) => void): Promise<boolean> {
  if (format === 'marketplace') {
    progress('downloading');
    await manage(sessionId, 'marketplaces', 'add', { source: entry.repository });
    return false;
  }
  if (entry.id === 'claude-plugins-official' || entry.id === 'mattpocock') throw Error('请选择插件市场。');
  const operationId = crypto.randomUUID();
  const unlisten = await listen<{ id: string; stage: InstallStage }>('community-progress', ({ payload }) => {
    if (payload.id === operationId) progress(payload.stage);
  });
  const result = await request('community.install', { id: entry.id, format, cwd, sessionId, operationId }).finally(unlisten);
  progress('registering');
  if (format === 'skill') {
    if (!result.paths?.length) throw Error('安装未返回技能文件，请重试。');
    const found = await manage<{ items: { id: string; kind: string; path: string }[] }>(sessionId, 'imports', 'discover', { sources: [], paths: result.paths });
    const items = found.items.filter(item => item.kind === 'skill');
    if (items.length !== result.paths.length) throw Error('技能文件尚未准备完整，请重试。');
    await manage(sessionId, 'imports', 'install', { items });
    for (const item of items) await manage(sessionId, 'imports', 'enable', { id: item.id });
    return false;
  } else if (format === 'plugin') {
    if (!result.installed) throw Error('插件尚未安装完成，请重试。');
    return true;
  } else {
    if (!result.config) throw Error('安装未返回 MCP 配置，请重试。');
    await manage(sessionId, 'mcp', 'install', { name: entry.id, scope: 'user', config: result.config });
    progress('connecting');
    const connected = await manage(sessionId, 'mcp', 'reconnect', { id: entry.id });
    return connected.restartRequired === true;
  }
}
