'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { CUCError, CODES } = require('../errors');
const store = require('../store');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SERVER_BIN = path.join(ROOT_DIR, 'bin', 'cuc-server.js');
const MCP_BIN = path.join(ROOT_DIR, 'mcp', 'bin', 'cuc-mcp.js');

const MCP_USAGE = [
  '  cuc mcp [start] [-d|--background] [--lan] [--host HOST] [--port PORT]',
  '          [--server-host HOST] [--server-port PORT] [--origins ORIGINS] [-p|--profile 名称] [--multi-tenant]',
  '                                 启动 cuc-server 与 cuc-mcp（默认前台运行，允许跨域 *）',
  '  cuc mcp stop                   停止后台运行的 MCP 服务',
  '  cuc mcp restart [选项]         重启后台 MCP 服务',
  '  cuc mcp status [--json]        查看后台 MCP 服务状态与健康检查',
  '  cuc mcp logs [--tail N]        实时监控后台 MCP 服务日志',
  '  cuc mcp config [--json]        重新输出当前后台 MCP 服务的完整配置'
];

function mcpHelpText() {
  return [
    'MCP 服务管理命令（一键启动 cuc-server + cuc-mcp HTTP 模式）：',
    '',
    ...MCP_USAGE,
    '',
    '选项：',
    '  -d, --background       后台运行模式（等价于 --daemon；输出配置后退出终端）',
    '  --host <地址>          MCP 监听地址（默认 127.0.0.1）',
    '  --port <端口>          MCP 监听端口（默认 8788）',
    '  --server-host <地址>   cuc-server 监听地址（默认 127.0.0.1）',
    '  --server-port <端口>   cuc-server 监听端口（默认 8787）',
    '  --lan                  允许局域网访问 MCP（等价于 --host 0.0.0.0）',
    '  --origins <来源>       设置 CUC_MCP_ORIGINS（默认 * 允许所有跨域；传 "" 禁用跨域）',
    '  -p, --profile <名称>   指定 cuc-mcp 默认使用的用户配置名（默认使用当前激活配置）',
    '  --multi-tenant         启用多租户强隔离模式（强制校验 X-CUC-Profile，禁用 cuc_auth、cuc_profile 与 cuc_request）',
    '  --server-key <密钥>    自定义 cuc-server 密钥（默认自动随机生成）',
    '  --mcp-key <密钥>       自定义 MCP 密钥（默认自动随机生成）',
    '  --tail <行数>          logs 模式初始显示的历史日志行数（默认 50）',
    '  --json                 status / config 输出 JSON',
    '',
    '示例：',
    '  cuc mcp                        前台启动（默认允许跨域 *，实时监控日志，Ctrl+C 停止）',
    '  cuc mcp -d                     后台启动并输出完整 MCP 配置',
    '  cuc mcp -d --lan --port 8788   后台启动并允许局域网访问',
    '  cuc mcp logs                   实时监控后台服务日志',
    '  cuc mcp status                 查看后台服务状态',
    '  cuc mcp config                 重新查看后台服务的完整 MCP 配置',
    '  cuc mcp stop                   停止后台服务'
  ].join('\n') + '\n';
}

function getStateDir() {
  if (process.env.CUC_MCP_STATE_DIR) {
    return path.resolve(process.env.CUC_MCP_STATE_DIR);
  }
  return path.join(store.rootDir(), 'mcp');
}

function getStateFile() {
  return path.join(getStateDir(), 'state.json');
}

function getDaemonLogDir() {
  return path.join(getStateDir(), 'logs');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function parsePort(value, fallback, flagName) {
  const raw = value !== undefined ? value : fallback;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new CUCError(CODES.INVALID_PARAM, flagName + ' 应为 1-65535 之间的整数');
  }
  return num;
}

function parseTail(value) {
  if (value === undefined) return 50;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) {
    throw new CUCError(CODES.INVALID_PARAM, '--tail 应为非负整数');
  }
  return num;
}

function genKey() {
  return crypto.randomBytes(24).toString('hex');
}

function probeHostOf(host) {
  if (host === '0.0.0.0' || host === '::') return '127.0.0.1';
  return host;
}

function displayHostOf(host) {
  const probe = probeHostOf(host);
  if (host !== '0.0.0.0') return probe;
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')) {
        return item.address;
      }
    }
  }
  return probe;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function stopPidSafe(pid) {
  if (!isPidAlive(pid)) return false;
  try {
    process.kill(pid, 'SIGTERM');
  } catch (err) {
    if (err && err.code === 'ESRCH') return false;
  }
  for (let i = 0; i < 20; i++) {
    if (!isPidAlive(pid)) return true;
    await sleep(150);
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {}
  return true;
}

function readState() {
  const file = getStateFile();
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function saveState(data) {
  ensureDir(getStateDir());
  const file = getStateFile();
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}

function removeState() {
  const file = getStateFile();
  try { fs.unlinkSync(file); } catch {}
}

function writeTaggedLine(tag, line) {
  const prefix = '[' + tag + '] ';
  if (line.startsWith(prefix)) {
    process.stdout.write(line + '\n');
  } else {
    process.stdout.write(prefix + line + '\n');
  }
}

function buildClientConfigs(displayHost, mcpPort, apiKey) {
  const streamableUrl = 'http://' + displayHost + ':' + mcpPort + '/mcp';
  const sseUrl = 'http://' + displayHost + ':' + mcpPort + '/sse?key=' + apiKey;
  return {
    streamableHttp: {
      mcpServers: {
        cuc: {
          type: 'http',
          url: streamableUrl,
          headers: {
            'X-API-Key': apiKey
          }
        }
      }
    },
    sse: {
      mcpServers: {
        cuc: {
          url: sseUrl
        }
      }
    },
    claudeCli: 'claude mcp add --transport http cuc ' + streamableUrl + ' --header "X-API-Key: ' + apiKey + '"'
  };
}

function printFullConfig(info) {
  const corsDisplay = info.origins === '*'
    ? '* (允许所有跨域请求)'
    : (info.origins ? info.origins : '(未启用跨域)');
  const configs = buildClientConfigs(info.displayHost, info.mcpPort, info.mcpKey);

  const lines = [
    '',
    '==================================================',
    'cuc-server 与 cuc-mcp 已启动 (' + info.modeLabel + ')',
    'cuc-server     : http://' + info.serverHost + ':' + info.serverPort + ' (PID: ' + info.serverPid + ')',
    'cuc-mcp        : http://' + info.mcpHost + ':' + info.mcpPort + ' (PID: ' + info.mcpPid + ')',
    'CORS (Origins) : ' + corsDisplay,
    'CUC_MCP_KEY    : ' + info.mcpKey
  ];
  if (info.profile) {
    lines.push('默认配置       : ' + info.profile);
  }
  if (info.multiTenant) {
    lines.push('多租户隔离     : 已启用 (CUC_MULTI_TENANT=1)');
  }
  if (info.logDir) {
    lines.push('日志目录       : ' + info.logDir);
  }
  lines.push(
    '==================================================',
    '',
    '1) Streamable HTTP 客户端配置 (推荐，完整 mcpServers JSON):',
    JSON.stringify(configs.streamableHttp, null, 2),
    '',
    '2) 旧版 SSE 客户端配置 (完整 mcpServers JSON):',
    JSON.stringify(configs.sse, null, 2),
    '',
    '3) Claude Code CLI 添加命令:',
    configs.claudeCli,
    ''
  );
  process.stdout.write(lines.join('\n') + '\n');
}

function waitTcpPort(host, port, pid, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 8000);
  return new Promise(function (resolve) {
    function check() {
      if (!isPidAlive(pid)) {
        resolve(false);
        return;
      }
      const sock = net.connect({ host: host, port: port });
      sock.once('connect', function () {
        sock.destroy();
        resolve(true);
      });
      sock.once('error', function () {
        sock.destroy();
        if (Date.now() > deadline) {
          resolve(false);
          return;
        }
        setTimeout(check, 150);
      });
    }
    check();
  });
}

async function waitHealth(host, port, pid, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 8000);
  const url = 'http://' + host + ':' + port + '/health';
  while (Date.now() <= deadline) {
    if (!isPidAlive(pid)) return false;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}

async function verifyMcp(host, port, apiKey, origins) {
  const url = 'http://' + host + ':' + port + '/mcp';
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'X-API-Key': apiKey
  };
  if (origins === '*') {
    headers.Origin = 'http://localhost';
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'cuc-cli-mcp-check', version: '1.0.0' }
      }
    }),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) {
    const body = await res.text().catch(function () { return ''; });
    throw new Error('HTTP ' + res.status + ': ' + body);
  }
  await res.text();
  const sid = res.headers.get('mcp-session-id') || '';
  const acao = res.headers.get('access-control-allow-origin') || '';
  if (origins === '*' && acao !== '*') {
    throw new Error('CORS 验证失败：期望 Access-Control-Allow-Origin: *，实际为 ' + (acao || '(无)'));
  }
  if (sid) {
    await fetch(url, {
      method: 'DELETE',
      headers: { 'X-API-Key': apiKey, 'Mcp-Session-Id': sid },
      signal: AbortSignal.timeout(3000)
    }).catch(function () {});
  }
  const corsNote = origins === '*'
    ? ', CORS=*'
    : (origins ? ', CORS=' + origins : ', CORS=disabled');
  return '验证通过 (HTTP ' + res.status + ', session=' + (sid || '-') + corsNote + ')';
}

function readLogSnippet(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8').trim();
    }
  } catch {}
  return '';
}

function spawnBackgroundNode(scriptPath, args, envPatch, logFile) {
  const fd = fs.openSync(logFile, 'a');
  try {
    const child = spawn(process.execPath, [scriptPath].concat(args), {
      cwd: ROOT_DIR,
      env: Object.assign({}, process.env, envPatch),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd, fd]
    });
    child.unref();
    return child;
  } finally {
    fs.closeSync(fd);
  }
}

function attachLineCollector(stream, tag, state) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', function (chunk) {
    state.history.push(chunk);
    if (state.history.length > 200) state.history.shift();
    if (!state.live) return;
    buf += chunk;
    const parts = buf.split(/\r?\n/);
    for (let i = 0; i < parts.length - 1; i++) {
      writeTaggedLine(tag, parts[i]);
    }
    buf = parts[parts.length - 1];
  });
  stream.on('end', function () {
    if (state.live && buf) {
      writeTaggedLine(tag, buf);
      buf = '';
    }
  });
}

function flushBufferedHistory(tag, history) {
  const text = history.join('');
  if (!text) return;
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== '') writeTaggedLine(tag, lines[i]);
  }
}

function spawnForegroundNode(scriptPath, args, envPatch, tag) {
  const child = spawn(process.execPath, [scriptPath].concat(args), {
    cwd: ROOT_DIR,
    env: Object.assign({}, process.env, envPatch),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const logState = { live: false, history: [] };
  attachLineCollector(child.stdout, tag, logState);
  attachLineCollector(child.stderr, tag, logState);
  return { child: child, logState: logState };
}

function watchLogFiles(logEntries, watchPids, initialTail) {
  return new Promise(function (resolve) {
    const sources = logEntries.map(function (entry) {
      return { tag: entry.tag, path: entry.path, pos: 0, buf: '' };
    });

    if (initialTail >= 0) {
      for (const s of sources) {
        if (!s.path || !fs.existsSync(s.path)) continue;
        try {
          const text = fs.readFileSync(s.path, 'utf8');
          s.pos = Buffer.byteLength(text, 'utf8');
          if (initialTail > 0 && text.length > 0) {
            const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
            const slice = lines.slice(-initialTail);
            for (const line of slice) {
              if (line !== '') writeTaggedLine(s.tag, line);
            }
          }
        } catch {}
      }
    }

    let timer = null;
    function finish() {
      if (timer) clearInterval(timer);
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      resolve();
    }
    function onSignal() {
      finish();
    }
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    function poll() {
      for (const s of sources) {
        if (!s.path || !fs.existsSync(s.path)) continue;
        let stat;
        try { stat = fs.statSync(s.path); } catch { continue; }
        if (stat.size < s.pos) { s.pos = 0; s.buf = ''; }
        if (stat.size > s.pos) {
          const len = stat.size - s.pos;
          let fd;
          try {
            fd = fs.openSync(s.path, 'r');
            const buffer = Buffer.alloc(len);
            const bytesRead = fs.readSync(fd, buffer, 0, len, s.pos);
            s.pos += bytesRead;
            const combined = s.buf + buffer.subarray(0, bytesRead).toString('utf8');
            const parts = combined.split(/\r?\n/);
            for (let i = 0; i < parts.length - 1; i++) {
              writeTaggedLine(s.tag, parts[i]);
            }
            s.buf = parts[parts.length - 1];
          } catch {} finally {
            if (fd !== undefined) {
              try { fs.closeSync(fd); } catch {}
            }
          }
        }
      }

      if (watchPids.length > 0 && watchPids.every(function (p) { return !isPidAlive(p); })) {
        process.stdout.write('后台服务进程已全部退出，停止日志监控。\n');
        finish();
      }
    }

    poll();
    timer = setInterval(poll, 150);
  });
}

async function handleStop(quietIfStopped) {
  const state = readState();
  if (!state) {
    if (!quietIfStopped) {
      process.stdout.write('未检测到正在运行的后台 MCP 服务。\n');
    }
    return;
  }

  let stopped = false;
  if (isPidAlive(state.mcpPid)) {
    process.stdout.write('正在停止 cuc-mcp (PID: ' + state.mcpPid + ')...\n');
    await stopPidSafe(state.mcpPid);
    stopped = true;
  }
  if (isPidAlive(state.serverPid)) {
    process.stdout.write('正在停止 cuc-server (PID: ' + state.serverPid + ')...\n');
    await stopPidSafe(state.serverPid);
    stopped = true;
  }

  removeState();
  if (stopped) {
    process.stdout.write('后台服务已停止。\n');
  } else if (!quietIfStopped) {
    process.stdout.write('后台服务进程已不存在，已清理残留状态文件。\n');
  }
}

async function handleStatus(flags) {
  const state = readState();
  if (!state) {
    if (flags.json) {
      process.stdout.write(JSON.stringify({ running: false }, null, 2) + '\n');
    } else {
      process.stdout.write('状态: 未运行 (无后台实例记录)\n');
    }
    return;
  }

  const srvAlive = isPidAlive(state.serverPid);
  const mcpAlive = isPidAlive(state.mcpPid);
  const probe = probeHostOf(state.mcpHost);
  let health = null;
  let healthText = '不可达';

  if (mcpAlive) {
    try {
      const res = await fetch('http://' + probe + ':' + state.mcpPort + '/health', {
        signal: AbortSignal.timeout(2000)
      });
      const text = await res.text();
      if (res.ok) {
        try { health = JSON.parse(text); } catch { health = text; }
        healthText = '正常 (' + text + ')';
      } else {
        healthText = '异常 (HTTP ' + res.status + ')';
      }
    } catch {
      healthText = '异常 (健康检查失败)';
    }
  }

  if (flags.json) {
    process.stdout.write(JSON.stringify({
      running: srvAlive && mcpAlive,
      server: {
        url: 'http://' + state.serverHost + ':' + state.serverPort,
        pid: state.serverPid,
        alive: srvAlive
      },
      mcp: {
        url: 'http://' + state.mcpHost + ':' + state.mcpPort,
        pid: state.mcpPid,
        alive: mcpAlive
      },
      origins: state.origins,
      multiTenant: Boolean(state.multiTenant),
      health: health,
      startedAt: state.startedAt,
      logDir: state.logDir
    }, null, 2) + '\n');
    return;
  }

  process.stdout.write([
    '==================================================',
    'cuc-server     : http://' + state.serverHost + ':' + state.serverPort + ' [' + (srvAlive ? '运行中' : '已退出') + ', PID: ' + state.serverPid + ']',
    'cuc-mcp        : http://' + state.mcpHost + ':' + state.mcpPort + ' [' + (mcpAlive ? '运行中' : '已退出') + ', PID: ' + state.mcpPid + ']',
    '健康检查       : ' + healthText,
    'CORS (Origins) : ' + (state.origins || '(未启用)'),
    '多租户隔离     : ' + (state.multiTenant ? '已启用' : '未启用'),
    '启动时间       : ' + state.startedAt,
    '日志目录       : ' + state.logDir,
    '=================================================='
  ].join('\n') + '\n');
}

function handleConfig(flags) {
  const state = readState();
  if (!state) {
    throw new CUCError(CODES.INVALID_PARAM, '未检测到后台运行中的 MCP 服务。请先执行 cuc mcp -d 启动后台服务');
  }
  const srvAlive = isPidAlive(state.serverPid);
  const mcpAlive = isPidAlive(state.mcpPid);
  if (flags.json) {
    const configs = buildClientConfigs(state.displayHost, state.mcpPort, state.mcpKey);
    process.stdout.write(JSON.stringify({
      running: srvAlive && mcpAlive,
      serverUrl: 'http://' + state.serverHost + ':' + state.serverPort,
      mcpUrl: 'http://' + state.mcpHost + ':' + state.mcpPort,
      origins: state.origins,
      mcpKey: state.mcpKey,
      ...configs
    }, null, 2) + '\n');
    return;
  }
  if (!srvAlive || !mcpAlive) {
    process.stderr.write('警告: 后台服务进程已不完整或已退出，以下为上次记录的配置:\n');
  }
  printFullConfig({
    serverHost: state.serverHost,
    serverPort: state.serverPort,
    mcpHost: state.mcpHost,
    mcpPort: state.mcpPort,
    displayHost: state.displayHost,
    mcpKey: state.mcpKey,
    origins: state.origins,
    serverPid: state.serverPid,
    mcpPid: state.mcpPid,
    modeLabel: '后台运行',
    profile: state.profile || null,
    multiTenant: Boolean(state.multiTenant),
    logDir: state.logDir
  });
}

async function handleLogs(flags) {
  const state = readState();
  if (!state) {
    throw new CUCError(CODES.INVALID_PARAM, '未检测到后台 MCP 服务记录。请先执行 cuc mcp -d 启动后台服务，或直接运行 cuc mcp 在前台查看实时日志');
  }
  const tail = parseTail(flags.tail);
  process.stdout.write('正在实时监控后台日志 (目录: ' + state.logDir + ')，按 Ctrl+C 退出监控 (不会停止后台服务)...\n');
  process.stdout.write('--------------------------------------------------\n');
  await watchLogFiles([
    { tag: 'cuc-server', path: state.logFiles && state.logFiles.serverLog },
    { tag: 'cuc-mcp', path: state.logFiles && state.logFiles.mcpLog }
  ], [state.serverPid, state.mcpPid], tail);
}

async function handleStart(flags, forceBackground) {
  const background = !!(forceBackground || flags.background || flags.daemon);
  const serverHost = flags['server-host'] || process.env.CUC_SERVER_HOST || '127.0.0.1';
  const serverPort = parsePort(flags['server-port'], process.env.CUC_SERVER_PORT || 8787, '--server-port');
  const mcpHost = flags.lan ? '0.0.0.0' : (flags.host || process.env.CUC_MCP_HOST || '127.0.0.1');
  const mcpPort = parsePort(flags.port, process.env.CUC_MCP_PORT || 8788, '--port');
  // 默认允许所有跨域请求 (*)，仅在显式传入 --origins 时覆盖
  const origins = Object.prototype.hasOwnProperty.call(flags, 'origins') ? String(flags.origins) : '*';
  const serverKey = flags['server-key'] || process.env.CUC_SERVER_KEY || genKey();
  const mcpKey = flags['mcp-key'] || process.env.CUC_MCP_KEY || genKey();
  const multiTenant = Boolean(flags['multi-tenant']) || /^(1|true|yes)$/i.test(String(process.env.CUC_MULTI_TENANT || '').trim());
  const mcpProfile = flags.profile !== undefined ? store.validateProfileName(flags.profile) : null;

  if (background) {
    const existing = readState();
    if (existing && (isPidAlive(existing.serverPid) || isPidAlive(existing.mcpPid))) {
      throw new CUCError(
        CODES.INVALID_PARAM,
        '检测到已有后台 MCP 服务在运行 (server PID: ' + existing.serverPid + ', mcp PID: ' + existing.mcpPid + ')。请先执行 cuc mcp stop、cuc mcp restart，或使用 cuc mcp config / logs 查看'
      );
    }
    if (existing) removeState();
  }

  const serverUrl = 'http://' + serverHost + ':' + serverPort;
  const serverProbeHost = probeHostOf(serverHost);
  const mcpProbeHost = probeHostOf(mcpHost);
  const displayHost = displayHostOf(mcpHost);

  const serverEnv = {
    CUC_SERVER_HOST: serverHost,
    CUC_SERVER_PORT: String(serverPort),
    CUC_SERVER_KEY: serverKey
  };
  const mcpEnv = {
    CUC_SERVER_URL: serverUrl,
    CUC_SERVER_KEY: serverKey,
    CUC_MCP_KEY: mcpKey,
    CUC_MCP_ORIGINS: origins
  };
  if (multiTenant) {
    serverEnv.CUC_MULTI_TENANT = '1';
    mcpEnv.CUC_MULTI_TENANT = '1';
    mcpEnv.CUC_MCP_MULTI_TENANT = '1';
  }
  if (mcpProfile) {
    mcpEnv.CUC_PROFILE = mcpProfile;
  }

  if (background) {
    const logDir = getDaemonLogDir();
    ensureDir(logDir);
    const serverLog = path.join(logDir, 'cuc-server.log');
    const mcpLog = path.join(logDir, 'cuc-mcp.log');
    fs.writeFileSync(serverLog, '', 'utf8');
    fs.writeFileSync(mcpLog, '', 'utf8');

    let serverChild = null;
    let mcpChild = null;
    let startedOk = false;

    try {
      process.stdout.write('[1/3] 正在启动 cuc-server (' + serverHost + ':' + serverPort + ')...\n');
      serverChild = spawnBackgroundNode(SERVER_BIN, [], serverEnv, serverLog);
      if (!(await waitTcpPort(serverProbeHost, serverPort, serverChild.pid, 8000))) {
        const dump = readLogSnippet(serverLog);
        throw new Error('cuc-server 启动失败' + (dump ? '：\n' + dump : ''));
      }

      process.stdout.write('[2/3] 正在启动 cuc-mcp (' + mcpHost + ':' + mcpPort + ', CORS Origins: ' + (origins || '(disabled)') + ')...\n');
      mcpChild = spawnBackgroundNode(MCP_BIN, ['--http', '--host', mcpHost, '--port', String(mcpPort)], mcpEnv, mcpLog);
      if (!(await waitHealth(mcpProbeHost, mcpPort, mcpChild.pid, 8000))) {
        const dump = readLogSnippet(mcpLog);
        throw new Error('cuc-mcp 启动失败' + (dump ? '：\n' + dump : ''));
      }

      process.stdout.write('[3/3] 正在验证 MCP 鉴权、初始化接口与跨域配置...\n');
      const verifyMsg = await verifyMcp(mcpProbeHost, mcpPort, mcpKey, origins);
      process.stdout.write(verifyMsg + '\n');

      startedOk = true;
      saveState({
        serverPid: serverChild.pid,
        mcpPid: mcpChild.pid,
        serverHost: serverHost,
        serverPort: serverPort,
        mcpHost: mcpHost,
        mcpPort: mcpPort,
        displayHost: displayHost,
        origins: origins,
        mcpKey: mcpKey,
        profile: mcpProfile,
        multiTenant: multiTenant,
        startedAt: new Date().toISOString(),
        logDir: logDir,
        logFiles: { serverLog: serverLog, mcpLog: mcpLog }
      });

      printFullConfig({
        serverHost: serverHost,
        serverPort: serverPort,
        mcpHost: mcpHost,
        mcpPort: mcpPort,
        displayHost: displayHost,
        mcpKey: mcpKey,
        origins: origins,
        serverPid: serverChild.pid,
        mcpPid: mcpChild.pid,
        modeLabel: '后台模式',
        profile: mcpProfile,
        multiTenant: multiTenant,
        logDir: logDir
      });

      process.stdout.write([
        '服务已在后台持续运行。常用管理命令:',
        '  查看实时日志 : cuc mcp logs',
        '  查看运行状态 : cuc mcp status',
        '  再次查看配置 : cuc mcp config',
        '  停止后台服务 : cuc mcp stop'
      ].join('\n') + '\n');
      return;
    } finally {
      if (!startedOk) {
        if (mcpChild) await stopPidSafe(mcpChild.pid);
        if (serverChild) await stopPidSafe(serverChild.pid);
      }
    }
  }

  // 前台运行模式：默认模式，直接管道输出实时合并日志，Ctrl+C 优雅退出
  let serverProc = null;
  let mcpProc = null;
  let stopping = false;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    if (mcpProc) await stopPidSafe(mcpProc.child.pid);
    if (serverProc) await stopPidSafe(serverProc.child.pid);
  }

  try {
    process.stdout.write('[1/3] 正在启动 cuc-server (' + serverHost + ':' + serverPort + ')...\n');
    serverProc = spawnForegroundNode(SERVER_BIN, [], serverEnv, 'cuc-server');
    if (!(await waitTcpPort(serverProbeHost, serverPort, serverProc.child.pid, 8000))) {
      const dump = serverProc.logState.history.join('').trim();
      throw new Error('cuc-server 启动失败' + (dump ? '：\n' + dump : ''));
    }

    process.stdout.write('[2/3] 正在启动 cuc-mcp (' + mcpHost + ':' + mcpPort + ', CORS Origins: ' + (origins || '(disabled)') + ')...\n');
    mcpProc = spawnForegroundNode(MCP_BIN, ['--http', '--host', mcpHost, '--port', String(mcpPort)], mcpEnv, 'cuc-mcp');
    if (!(await waitHealth(mcpProbeHost, mcpPort, mcpProc.child.pid, 8000))) {
      const dump = mcpProc.logState.history.join('').trim();
      throw new Error('cuc-mcp 启动失败' + (dump ? '：\n' + dump : ''));
    }

    process.stdout.write('[3/3] 正在验证 MCP 鉴权、初始化接口与跨域配置...\n');
    const verifyMsg = await verifyMcp(mcpProbeHost, mcpPort, mcpKey, origins);
    process.stdout.write(verifyMsg + '\n');

    printFullConfig({
      serverHost: serverHost,
      serverPort: serverPort,
      mcpHost: mcpHost,
      mcpPort: mcpPort,
      displayHost: displayHost,
      mcpKey: mcpKey,
      origins: origins,
      serverPid: serverProc.child.pid,
      mcpPid: mcpProc.child.pid,
      modeLabel: '前台模式',
      profile: mcpProfile,
      multiTenant: multiTenant,
      logDir: ''
    });

    process.stdout.write('按 Ctrl+C 停止服务，以下为实时运行日志:\n');
    process.stdout.write('--------------------------------------------------\n');

    flushBufferedHistory('cuc-server', serverProc.logState.history);
    flushBufferedHistory('cuc-mcp', mcpProc.logState.history);
    serverProc.logState.live = true;
    mcpProc.logState.live = true;

    await new Promise(function (resolve, reject) {
      function onSignal() {
        cleanupListeners();
        shutdown().then(resolve, resolve);
      }
      function onChildExit(name, code, signal) {
        if (stopping) return;
        cleanupListeners();
        shutdown().then(function () {
          reject(new Error(name + ' 已意外退出 (code=' + code + ', signal=' + (signal || 'none') + ')'));
        });
      }
      function onServerExit(code, signal) { onChildExit('cuc-server', code, signal); }
      function onMcpExit(code, signal) { onChildExit('cuc-mcp', code, signal); }
      function cleanupListeners() {
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        serverProc.child.removeListener('exit', onServerExit);
        mcpProc.child.removeListener('exit', onMcpExit);
      }

      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);
      serverProc.child.once('exit', onServerExit);
      mcpProc.child.once('exit', onMcpExit);
    });
  } catch (error) {
    await shutdown();
    throw error;
  }
}

async function handleMcp(positionals, flags) {
  const sub = positionals[1] || 'start';
  if (sub === 'help') {
    process.stdout.write(mcpHelpText());
    return;
  }
  if (sub === 'start') {
    return handleStart(flags, false);
  }
  if (sub === 'stop') {
    return handleStop(false);
  }
  if (sub === 'restart') {
    await handleStop(true);
    return handleStart(flags, true);
  }
  if (sub === 'status') {
    return handleStatus(flags);
  }
  if (sub === 'logs') {
    return handleLogs(flags);
  }
  if (sub === 'config') {
    return handleConfig(flags);
  }
  throw new CUCError(CODES.INVALID_PARAM, '未知 mcp 子命令：' + sub + '。运行 cuc mcp help 查看用法');
}

module.exports = {
  handleMcp,
  MCP_USAGE,
  mcpHelpText,
  buildClientConfigs
};
