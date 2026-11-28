import * as fs from 'node:fs/promises';
import path from 'node:path';

const plugins = {
  ponytail: { source: 'npm:@dietrichgebert/ponytail' },
  'grill-me': { marketplace: 'https://github.com/mattpocock/skills', source: 'mattpocock-skills@mattpocock' },
};
const exists = file => fs.lstat(file).then(info => info.isFile() && !info.isSymbolicLink(), error => { if (error.code === 'ENOENT') return false; throw error; });
const readJson = file => fs.readFile(file, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return undefined; throw error; });
const inside = (directory, relative) => {
  const target = path.resolve(directory, relative);
  const tail = path.relative(directory, target);
  if (!tail || path.isAbsolute(tail) || tail.split(path.sep).includes('..')) throw Error('社区安装文件路径无效。');
  return target;
};
async function atomicWrite(file, bytes) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.pending`;
  const handle = await fs.open(temporary, 'w');
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  await fs.rename(temporary, file);
}
async function download(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Better-OMP-Desktop community installer' }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw Error(`下载社区能力失败（HTTP ${response.status}）：${url}`);
  return response;
}

async function installMattSource(root, complete, progress) {
  const directory = path.join(root, complete ? 'community/grill-me-marketplace' : 'community/grill-me');
  const receiptPath = path.join(directory, 'installation.json');
  let receipt = await readJson(receiptPath);
  const main = complete ? '.claude-plugin/marketplace.json' : 'skills/grilling/SKILL.md';
  if (receipt && (!/^[a-f0-9]{40}$/.test(receipt.revision) || !Array.isArray(receipt.files) || !receipt.files.includes(main) || !receipt.files.includes('LICENSE'))) throw Error('grilling 安装记录不完整，请保留本地修改后移开 installation.json 再重试。');
  if (receipt && (await Promise.all(receipt.files.map(file => exists(inside(directory, file))))).every(Boolean)) return directory;

  progress('downloading');
  const revision = receipt?.revision ?? (await (await download('https://api.github.com/repos/mattpocock/skills/commits/main')).json()).sha;
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('无法确认 grilling 的上游版本，请重试。');
  const archive = await (await download(`https://codeload.github.com/mattpocock/skills/tar.gz/${revision}`)).arrayBuffer();
  progress('installing');
  const entries = await new Bun.Archive(archive).files();
  const files = new Map();
  for (const [name, file] of entries) {
    const relative = name.slice(name.indexOf('/') + 1);
    if (complete || relative === 'LICENSE' || relative.startsWith('skills/productivity/grilling/')) {
      const target = complete ? relative : relative.replace('skills/productivity/grilling/', 'skills/grilling/');
      inside(directory, target);
      files.set(target, file);
    }
  }
  if (!files.has(main) || !files.has('LICENSE')) throw Error('上游包缺少 grilling 技能、市场描述或许可证，请重试。');
  if (!receipt) {
    receipt = { revision, files: [...files.keys()] };
    // 先记录本次上游身份，中断后继续补齐同一版本的缺失文件。
    await atomicWrite(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  }
  for (const relative of receipt.files) {
    const target = inside(directory, relative);
    if (await exists(target)) continue;
    const file = files.get(relative);
    if (!file) throw Error(`上游包缺少已记录的文件：${relative}`);
    await atomicWrite(target, new Uint8Array(await file.arrayBuffer()));
  }
  return directory;
}

function environment(root, directory) {
  const cache = path.join(root, 'cache/community');
  return {
    BUN_BE_BUN: '1',
    BUN_INSTALL_CACHE_DIR: path.join(cache, 'npm/bun'),
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: path.join(cache, 'npm/transpiler'),
    npm_config_cache: path.join(cache, 'npm'),
    npm_config_userconfig: path.join(cache, 'npm/npmrc'),
    PI_NATIVES_DIR: path.join(cache, 'npm/natives'),
    HOME: path.join(cache, 'npm/home'), USERPROFILE: path.join(cache, 'npm/home'),
    APPDATA: path.join(cache, 'npm/home/AppData/Roaming'), LOCALAPPDATA: path.join(cache, 'npm/home/AppData/Local'),
    TEMP: path.join(cache, 'temp'), TMP: path.join(cache, 'temp'), TMPDIR: path.join(cache, 'temp'),
    CODEGRAPH_INSTALL_DIR: directory,
    XDG_CACHE_HOME: path.join(cache, 'npm/xdg'),
  };
}
async function run(executable, args, directory, env, label = '社区能力') {
  const child = Bun.spawn([executable, ...args], { cwd: directory, env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', windowsHide: true });
  const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (status !== 0) throw Error(`${label}安装或检查失败，可重试：${(stderr || stdout).trim().slice(-4000) || `退出码 ${status}`}`);
  return stdout.trim();
}
async function installPlugin(root, runtime, id, progress) {
  const definition = plugins[id];
  const directory = path.join(root, 'community', id);
  await fs.mkdir(directory, { recursive: true });
  const env = { ...environment(root, directory), OMP_USER_ROOT: path.join(root, 'omp') };
  for (const folder of [env.TEMP, env.BUN_INSTALL_CACHE_DIR, env.HOME, env.APPDATA, env.LOCALAPPDATA]) await fs.mkdir(folder, { recursive: true });
  // OMP 命令使用编译入口，只有其 npm 子进程再切换到随包 Bun。
  env.BUN_BE_BUN = '0';
  if (id === 'ponytail') env.npm_config_registry = 'https://registry.npmjs.org/';
  const invoke = args => run(runtime, ['plugin', ...args], directory, env);
  const listed = () => invoke(['list', '--json']).then(JSON.parse);
  const select = value => id === 'ponytail'
    ? value.npm?.find(plugin => plugin.name === '@dietrichgebert/ponytail')
    : value.marketplace?.find(plugin => plugin.id === definition.source && plugin.scope === 'user');
  let plugin = select(await listed());
  if (!plugin) {
    if (definition.marketplace) {
      const name = (process.env.OMP_PROFILE !== undefined ? process.env.OMP_PROFILE : process.env.PI_PROFILE)?.trim();
      const profile = name && name !== 'default' ? name : undefined;
      const registry = await readJson(path.join(root, 'omp', ...(profile ? ['profiles', profile] : []), 'marketplaces.json'));
      if (!registry?.marketplaces?.some(market => market.name === 'mattpocock')) await invoke(['marketplace', 'add', await installMattSource(root, true, progress)]);
    }
    progress(id === 'ponytail' ? 'downloading_and_installing' : 'installing');
    await invoke(['install', definition.source, ...(definition.marketplace ? ['--scope', 'user'] : [])]);
    plugin = select(await listed());
  }
  const installed = id === 'ponytail' ? plugin?.path : plugin?.entries?.find(entry => entry.scope === 'user')?.installPath ?? plugin?.entries?.[0]?.installPath;
  if (!installed || !path.isAbsolute(installed)) throw Error('插件安装记录尚未完成，请重试安装。');
  const managed = path.join(root, 'omp');
  const relative = path.relative(managed, await fs.realpath(installed));
  if (path.isAbsolute(relative) || relative.split(path.sep).includes('..')) throw Error('现有插件位于外部目录，请先在插件管理中处理该安装。');
  if (id === 'grill-me') {
    const canonical = path.join(installed, 'skills/productivity/grilling/SKILL.md');
    const alias = path.join(installed, 'skills/productivity/grill-me/SKILL.md');
    const skill = await fs.readFile(canonical, 'utf8');
    if (!/^name:\s*grilling\s*$/m.test(skill) || !await exists(path.join(installed, 'LICENSE'))) throw Error('插件中的 grilling 技能或许可证不完整，请保留本地修改后修复安装。');
    const original = 'Call the Skill tool with "grilling".';
    const replacement = 'Read skill://grilling with the read tool, then follow its instructions.';
    const content = await fs.readFile(alias, 'utf8');
    if (content.includes(original)) await atomicWrite(alias, content.replace(original, replacement));
  }
  if (id === 'grill-me' || plugin.enabled === false) await invoke(['enable', id === 'ponytail' ? '@dietrichgebert/ponytail' : definition.source, ...(definition.marketplace ? ['--scope', 'user'] : [])]);
  return { ...definition, installed: true };
}
async function codegraphConfiguration(root, directory) {
  const platform = path.join(directory, 'node_modules/@colbymchenry', `codegraph-${process.platform}-${process.arch}`);
  const command = path.join(platform, process.platform === 'win32' ? 'node.exe' : 'node');
  const entry = path.join(platform, 'lib/dist/bin/codegraph.js');
  if (!await exists(command) || !await exists(entry)) return undefined;
  const args = ['--liftoff-only', '--disable-warning=ExperimentalWarning', '--max-semi-space-size=16', entry];
  const env = environment(root, directory);
  // 平台包内的 Node 与官方启动参数保持一致，避免 Bun 对 SQLite、Worker 的差异。
  const version = await run(command, [...args, '--version'], directory, env);
  if (!/\d+\.\d+\.\d+/.test(version)) throw Error('CodeGraph 未返回有效版本，请重试安装。');
  delete env.BUN_BE_BUN;
  return { name: 'codegraph', config: { type: 'stdio', command, args: [...args, 'serve', '--mcp'], env }, installed: true };
}
async function installCodegraph(root, runtime, progress) {
  const directory = path.join(root, 'community/codegraph');
  const env = environment(root, directory);
  for (const folder of [directory, env.BUN_INSTALL_CACHE_DIR, env.TEMP, env.HOME, env.APPDATA, env.LOCALAPPDATA]) await fs.mkdir(folder, { recursive: true });
  const current = await codegraphConfiguration(root, directory);
  if (current) return current;
  progress('downloading_and_installing');
  env.npm_config_registry = 'https://registry.npmjs.org/';
  const packagePath = path.join(directory, 'package.json');
  let manifest = await readJson(packagePath);
  if (!manifest) {
    const metadata = await (await download('https://registry.npmjs.org/@colbymchenry%2fcodegraph/latest')).json();
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(metadata.version)) throw Error('无法确认 CodeGraph 的 npm 版本，请重试。');
    // 主包和平台包必须匹配；固定本次解析版本以支持中断重试。
    manifest = { private: true, dependencies: { '@colbymchenry/codegraph': metadata.version, [`@colbymchenry/codegraph-${process.platform}-${process.arch}`]: metadata.version } };
    await atomicWrite(packagePath, JSON.stringify(manifest, null, 2) + '\n');
  }
  const mainVersion = manifest.dependencies?.['@colbymchenry/codegraph'];
  if (!mainVersion || manifest.dependencies?.[`@colbymchenry/codegraph-${process.platform}-${process.arch}`] !== mainVersion) throw Error('CodeGraph 的主包与平台包版本不一致，请保留本地修改后修正 package.json 再重试。');
  await run(runtime, ['install', '--backend=copyfile', '--ignore-scripts', '--no-progress', '--force'], directory, env);
  const result = await codegraphConfiguration(root, directory);
  if (!result) throw Error('CodeGraph 平台包未安装完整，请重试安装。');
  return result;
}


// 选择官方 Windows x64 baseline 以覆盖不支持 AVX2 的桌面电脑。
// 固定版本与发行清单的 SHA-256，升级由桌面维护者验证命令和配对后更新。
const browseRelease = {
  version: "0.1.5",
  sha256: "dd07e1062804a0a2e3a4be9fed81839de3ec304fce059f587fc10e8ae06d79bc",
  executableHash: "6a7a837f8ebd0d516ffc22aeb3a566048b37da8ca167b415d72f6892eb7fdb13",
  url: "https://anoma.ly/release/browse/files/dd07e1062804a0a2e3a4be9fed81839de3ec304fce059f587fc10e8ae06d79bc/opencode-browse-windows-x64-baseline-0.1.5.tgz",
  extensionHash: "5527b8e2865068ebd4060c6274ce7633bc06e1d2080fd19974a1cf9c7a7fe18d",
};
const sha256 = bytes => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
// 上游 public/manifest.json 的公开标识，非打包版使用中继认可的固定扩展 ID。
const browseExtensionKey = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAjWdgsBDUPCHO2u5bq3/Us1sLm+kiehLZBL0HIu3stwivGW+bgCDsD8KAEMFJcY04u3iudffTeEGdEe8pQfL7BSNRvyslszmvJrsoP7bVUKXrnRTw3CUsRjnwbqMoMElwegiCFUXPnqQ9ZeA2NGEhmWMyDXqqZxOo0z2q66GTgz9McbXOBK2QXYBPjUWxud814wSrE1lIQ2G58nQVeZenI3/PXZ4f1SACn6SdkiCR44NZwz89I1ISxftongLDED/1dlnivqJBzAtN1s2i+jWplLtOmLJJkh1LQ2jP3gWvYY1zT2RHJIw874SSrrhFt4Hguvo/L0Ge7ixvGp5tDAP2wwIDAQAB";
async function installBrowseExtension(directory) {
  const target = path.join(directory, "extension");
  const manifestPath = path.join(target, "manifest.json");
  const manifest = await readJson(manifestPath).catch(error => { if (!(error instanceof SyntaxError)) throw error; });
  if (manifest?.version === browseRelease.version && manifest.key === browseExtensionKey && await exists(path.join(target, "background.js"))) return;
  const url = `https://github.com/anomalyco/browse/releases/download/v${browseRelease.version}/browse-extension-${browseRelease.version}.zip`;
  const archive = await (await download(url)).arrayBuffer();
  if (sha256(archive) !== browseRelease.extensionHash) throw Error("Browse 扩展与官方发行清单的 SHA-256 不符，请重试。");
  const temporary = await fs.mkdtemp(path.join(directory, ".extension-"));
  try {
    const zip = path.join(temporary, "browse.zip");
    const extracted = path.join(temporary, "files");
    await fs.writeFile(zip, new Uint8Array(archive));
    await fs.mkdir(extracted);
    const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
    const unpack = Bun.spawnSync([tar, "-xf", zip, "-C", extracted], { windowsHide: true });
    if (unpack.exitCode !== 0) throw Error("无法解压 Browse 浏览器扩展，请重试。");
    const files = await fs.readdir(extracted, { recursive: true, withFileTypes: true });
    const metadata = await readJson(path.join(extracted, "manifest.json"));
    if (metadata?.version !== browseRelease.version) throw Error("Browse 浏览器扩展版本不符。");
    for (const file of files) {
      if (!file.isFile() || file.name === "manifest.json") continue;
      const source = path.join(file.parentPath, file.name);
      await atomicWrite(inside(target, path.relative(extracted, source)), await fs.readFile(source));
    }
    await atomicWrite(path.join(target, "LICENSE"), await fs.readFile(path.join(directory, "LICENSE")));
    await atomicWrite(manifestPath, JSON.stringify({ ...metadata, key: browseExtensionKey }, null, 2));
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
async function installBrowse(root) {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Browse 当前支持 Windows x64。");
  const directory = path.join(root, "community/browse");
  const command = path.join(directory, "browse.exe"), license = path.join(directory, "LICENSE");
  const complete = await exists(command) && await exists(license)
    && sha256(await Bun.file(command).bytes()) === browseRelease.executableHash;
  if (!complete) {
    const archive = await (await download(browseRelease.url)).arrayBuffer();
    if (sha256(archive) !== browseRelease.sha256) throw Error("Browse 安装包与官方发行清单的 SHA-256 不符，请重试。");
    const files = await new Bun.Archive(archive).files();
    const executable = files.get("package/bin/browse.exe"), copy = files.get("package/LICENSE");
    if (!executable || !copy) throw Error("Browse 安装包缺少程序或许可证。");
    const bytes = await executable.bytes();
    if (sha256(bytes) !== browseRelease.executableHash) throw Error("Browse 程序校验失败。");
    await atomicWrite(license, await copy.bytes());
    await atomicWrite(command, bytes);
  }
  let extensionError;
  try { await installBrowseExtension(directory); }
  catch (error) { extensionError = error instanceof Error ? error.message : String(error); }
  return { name: "omp browse", version: browseRelease.version, installed: true, extensionError, config: {
    type: "stdio", command, args: ["mcp"], env: {
      OPENCODE_BROWSER_HOME: path.join(directory, "state"),
      OPENCODE_BROWSER_AUTO_UPDATE: "off",
      OPENCODE_BROWSER_PORT: "19995",
    },
  } };
}
export async function installCommunity({ root, runtime = process.execPath, id, format }, progress = () => {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw Error('社区安装数据目录必须是绝对路径。');
  if (process.platform === 'win32' && /^C:\\$/i.test(path.parse(root).root)) throw Error('请先选择非 C 盘的数据目录，再安装社区能力。');
  if (format === 'plugin' && Object.hasOwn(plugins, id)) return installPlugin(root, runtime, id, progress);
  if (id === 'grill-me' && format === 'skill') return { paths: [path.join(await installMattSource(root, false, progress), 'skills/grilling/SKILL.md')], installed: true };
  if (id === 'codegraph' && format === 'mcp') return installCodegraph(root, runtime, progress);
  if (id === 'browse' && format === 'mcp') return installBrowse(root);
  throw Error('未知的社区能力或安装格式。');
}

if (import.meta.main) {
  const send = data => process.stdout.write(JSON.stringify(data) + '\n');
  try {
    const value = await installCommunity(JSON.parse(await Bun.stdin.text()), progress => send({ progress }));
    send({ ok: true, value });
  } catch (error) {
    send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  }
}
