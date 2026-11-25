'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'bin', 'cuc.js');

function getFreePort() {
  return new Promise(function (resolve, reject) {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', function () {
      const addr = srv.address();
      const port = addr.port;
      srv.close(function () { resolve(port); });
    });
  });
}

function runCli(args, home) {
  const env = Object.assign({}, process.env, {
    CUC_CLI_HOME: home,
    NO_COLOR: '1'
  });
  delete env.CUC_MCP_STATE_DIR;
  delete env.CUC_MCP_ORIGINS;
  delete env.CUC_MCP_KEY;
  delete env.CUC_SERVER_KEY;
  try {
    const stdout = execFileSync(process.execPath, [CLI].concat(args), {
      encoding: 'utf8',
      env: env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { code: 0, stdout: stdout, stderr: '' };
  } catch (error) {
    return {
      code: typeof error.status === 'number' ? error.status : 1,
      stdout: String(error.stdout || ''),
      stderr: String(error.stderr || '')
    };
  }
}

test('cuc mcp help 与参数校验', function () {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-mcp-cmd-'));
  try {
    const help = runCli(['mcp', 'help'], home);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /MCP 服务管理命令/);
    assert.match(help.stdout, /--origins/);

    const unknown = runCli(['mcp', 'nope'], home);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /未知 mcp 子命令：nope/);

    const badPort = runCli(['mcp', 'start', '-d', '--port', '99999'], home);
    assert.equal(badPort.code, 1);
    assert.match(badPort.stderr, /--port 应为 1-65535 之间的整数/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('cuc mcp 后台生命周期：默认允许所有跨域、输出完整配置、status/config/stop', async function () {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-mcp-cmd-'));
  const serverPort = await getFreePort();
  const mcpPort = await getFreePort();

  try {
    const started = runCli([
      'mcp', '-d',
      '--server-port', String(serverPort),
      '--port', String(mcpPort)
    ], home);
    assert.equal(started.code, 0, started.stderr || started.stdout);
    assert.match(started.stdout, /CORS=\*/);
    assert.match(started.stdout, /"mcpServers"/);
    assert.match(started.stdout, /"type": "http"/);
    assert.match(started.stdout, /\/sse\?key=/);

    // 验证第三方 Origin 跨域预检放行
    const preflight = await fetch('http://127.0.0.1:' + mcpPort + '/mcp', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://cross-origin.example',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, X-API-Key'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');

    const statusRes = runCli(['mcp', 'status', '--json'], home);
    assert.equal(statusRes.code, 0);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.equal(statusJson.running, true);
    assert.equal(statusJson.origins, '*');
    assert.equal(statusJson.health.ok, true);

    const cfgRes = runCli(['mcp', 'config', '--json'], home);
    assert.equal(cfgRes.code, 0);
    const cfgJson = JSON.parse(cfgRes.stdout);
    assert.equal(cfgJson.running, true);
    assert.equal(cfgJson.streamableHttp.mcpServers.cuc.url, 'http://127.0.0.1:' + mcpPort + '/mcp');
    assert.equal(cfgJson.streamableHttp.mcpServers.cuc.headers['X-API-Key'], cfgJson.mcpKey);

    const stopRes = runCli(['mcp', 'stop'], home);
    assert.equal(stopRes.code, 0);
    assert.match(stopRes.stdout, /后台服务已停止/);

    const afterStop = runCli(['mcp', 'status', '--json'], home);
    assert.equal(afterStop.code, 0);
    assert.deepEqual(JSON.parse(afterStop.stdout), { running: false });
  } finally {
    runCli(['mcp', 'stop'], home);
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('cuc mcp 默认前台运行：允许跨域、输出完整配置与实时日志', async function () {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuc-mcp-fg-'));
  const serverPort = await getFreePort();
  const mcpPort = await getFreePort();

  const env = Object.assign({}, process.env, {
    CUC_CLI_HOME: home,
    NO_COLOR: '1'
  });
  delete env.CUC_MCP_ORIGINS;
  delete env.CUC_MCP_KEY;
  delete env.CUC_SERVER_KEY;

  const child = spawn(process.execPath, [
    CLI, 'mcp',
    '--server-port', String(serverPort),
    '--port', String(mcpPort)
  ], {
    env: env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', function (chunk) { stdout += chunk; });
  child.stderr.on('data', function (chunk) { stderr += chunk; });

  try {
    // 等待实时日志分隔线出现，说明已完成启动、自检与完整配置输出
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (stdout.includes('以下为实时运行日志:')) break;
      if (child.exitCode !== null) {
        throw new Error('前台进程提前退出: ' + stderr + '\n' + stdout);
      }
      await new Promise(function (r) { setTimeout(r, 100); });
    }
    assert.match(stdout, /前台模式/);
    assert.match(stdout, /CORS=\*/);
    assert.match(stdout, /"mcpServers"/);
    assert.match(stdout, /以下为实时运行日志:/);

    // 触发一次请求并确认实时日志能输出到 stdout
    const res = await fetch('http://127.0.0.1:' + mcpPort + '/health', {
      headers: { Origin: 'https://fg-check.example' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');

    const logDeadline = Date.now() + 3000;
    while (Date.now() < logDeadline && !stdout.includes('[cuc-mcp] GET /health 200')) {
      await new Promise(function (r) { setTimeout(r, 100); });
    }
    assert.match(stdout, /\[cuc-mcp\] GET \/health 200/);
  } finally {
    child.kill('SIGTERM');
    await new Promise(function (resolve) {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      setTimeout(function () {
        try { child.kill('SIGKILL'); } catch {}
        resolve();
      }, 3000);
    });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
