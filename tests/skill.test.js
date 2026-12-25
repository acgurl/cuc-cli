'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { syncSkill } = require('../scripts/sync-skill');
const { TOOLS, PARAMS } = require('../mcp/src/catalog');
const { listTools, buildRequest } = require('../mcp/src/tools');
const { createClient } = require('../mcp/src/client');
const { createMcp } = require('../mcp/src');
const { buildArgv, createServer } = require('../src/server');
const { parseArgs, COMMANDS } = require('../src/cli');

const cli = path.resolve(__dirname, '../bin/cuc.js');
const source = path.resolve(__dirname, '../skills/cuc-campus');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-skill-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(cwd, args) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, CUC_CLI_HOME: cwd, CUC_PROFILE: 'default' }
  });
  if (res.error) throw res.error;
  return res;
}

test('Skill 主入口引用所有文档，生成表与当前 MCP 工具、操作及路由同步', () => {
  assert.deepEqual(syncSkill(false), [], '运行 npm run skill:sync 更新速查表');
  const main = fs.readFileSync(path.join(source, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(main, /^---\nname: cuc-campus\ndescription: [^\n]+\n---\n/);
  const refs = [...main.matchAll(/\]\(references\/([a-z-]+\.md)\)/g)].map(m => m[1]);
  assert.deepEqual(refs.sort(), fs.readdirSync(path.join(source, 'references')).sort());
  const docs = refs.map(name => fs.readFileSync(path.join(source, 'references', name), 'utf8')).join('\n');
  const names = [...docs.matchAll(/^### `(cuc_\w+)`\r?$/gm)].map(m => m[1]);
  assert.deepEqual(names.sort(), listTools().map(t => t.name).sort());
  assert.doesNotMatch(docs, /sample_\w+/);
});

test('所有多租户只读操作都能经 HTTP 白名单转为相同 CLI 子命令和选项', () => {
  const multi = { multiTenant: true };
  for (const item of listTools(multi)) {
    const tool = TOOLS.find(t => t.name === item.name);
    assert.ok(tool.path, item.name);
    assert.equal(item.inputSchema.properties.profile, undefined);
    for (const [action, params] of Object.entries(tool.actions || { '': {} })) {
      const args = action ? { action } : {};
      const flags = { json: true };
      for (const [name, ref] of Object.entries(params)) {
        const def = PARAMS[ref === true ? name : ref];
        args[name] = def.enum?.[0] ?? def.minimum ?? (def.type === 'boolean' ? true : 'test');
        flags[def.flag || name] = args[name] === true ? true : String(args[name]);
      }
      const spec = buildRequest(item.name, args, multi);
      const url = new URL(spec.path, 'http://localhost');
      url.search = new URLSearchParams(spec.query).toString();
      const parsed = parseArgs(buildArgv(url));
      assert.deepEqual(parsed.positionals, [...tool.path, action].filter(Boolean));
      assert.equal(typeof COMMANDS[parsed.positionals[0]], 'function');
      assert.deepEqual(parsed.flags, flags, spec.path);
    }
  }
  assert.throws(() => buildArgv(new URL('http://localhost/skill/install')), /不允许/);
});

test('MCP 分页上限匹配 CLI 的 50 条和 100 条两种限制', () => {
  for (const [name, action] of [['cuc_card', 'tx'], ['cuc_message', 'list'], ['cuc_notice', 'list'], ['cuc_activity', 'list'], ['cuc_activity', 'my']]) {
    assert.equal(listTools().find(t => t.name === name).inputSchema.properties.size.maximum, 50);
    assert.equal(buildRequest(name, { action, size: 50 }).query.size, 50);
    assert.throws(() => buildRequest(name, { action, size: 51 }), /50/);
  }
  assert.equal(buildRequest('cuc_mail', { action: 'list', size: 100 }).query.size, 100);
});

test('从其他工作目录安装完整 Skill，拒绝覆盖和误传选项', t => {
  const cwd = tempDir(t);
  const info = run(cwd, ['skill', 'path', '--json']);
  assert.equal(info.status, 0, info.stderr);
  assert.equal(JSON.parse(info.stdout).path, source);
  const typo = run(cwd, ['skill', 'install', '--dirs', 'unexpected']);
  assert.equal(typo.status, 1);
  assert.equal(fs.existsSync(path.join(cwd, '.claude')), false);
  for (const dir of [null, '自定义 skills']) {
    const args = ['skill', 'install', '--json'];
    if (dir) args.push('--dir', dir);
    const target = path.join(cwd, dir || '.claude/skills', 'cuc-campus');
    const res = run(cwd, args);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout), { name: 'cuc-campus', path: target });
    assert.deepEqual(fs.readdirSync(target).sort(), ['SKILL.md', 'references']);
    const files = ['SKILL.md', ...fs.readdirSync(path.join(source, 'references')).map(f => 'references/' + f)];
    for (const file of files) {
      assert.deepEqual(fs.readFileSync(path.join(target, file)), fs.readFileSync(path.join(source, file)));
    }
    const installed = path.join(target, 'SKILL.md');
    fs.appendFileSync(installed, '本地修改');
    const retry = run(cwd, args);
    assert.equal(retry.status, 1);
    assert.match(retry.stderr, /未覆盖/);
    assert.match(fs.readFileSync(installed, 'utf8'), /本地修改$/);
  }
});

test('空白配置下 CLI、HTTP、MCP 对登录状态的实际响应一致', async t => {
  const cwd = tempDir(t);
  const before = process.env.CUC_CLI_HOME;
  process.env.CUC_CLI_HOME = cwd;
  t.after(() => {
    if (before === undefined) delete process.env.CUC_CLI_HOME;
    else process.env.CUC_CLI_HOME = before;
  });
  const expected = { loggedIn: false, profileName: 'default' };
  const cliResult = run(cwd, ['status', '--json']);
  assert.equal(cliResult.status, 0, cliResult.stderr);
  assert.deepEqual(JSON.parse(cliResult.stdout), expected);
  const key = 'temporary-local-test';
  const server = createServer({ key, multiTenant: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = createClient({ url: `http://127.0.0.1:${server.address().port}`, key, profile: 'default' });
  assert.deepEqual(await request('/status'), expected);
  const handle = createMcp({ request });
  const res = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'cuc_status', arguments: {} } });
  assert.equal(res.error, undefined);
  assert.ok(!res.result.isError);
  assert.deepEqual(JSON.parse(res.result.content[0].text), expected);
});
