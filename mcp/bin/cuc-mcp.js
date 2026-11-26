#!/usr/bin/env node
'use strict';

const { start, startHttp } = require('../src/index');
const { VERSION } = require('../src/tools');

const USAGE = [
  '用法：cuc-mcp [选项]',
  '',
  '  --stdio              通过标准输入输出运行（默认）',
  '  --http               以 HTTP 模式运行（Streamable HTTP + 旧版 SSE）',
  '  --host <地址>        HTTP 监听地址，默认 127.0.0.1',
  '  --port <端口>        HTTP 监听端口，默认 8788',
  '  --profile <名称>     默认使用的用户配置名（覆盖当前激活配置）',
  '  --multi-tenant       启用多租户强隔离模式（禁用 cuc_auth / cuc_profile / cuc_request 与 profile 参数）',
  '  -v, --version        显示版本',
  '  -h, --help           显示帮助',
  '',
  'HTTP 环境变量：CUC_MCP_KEY、CUC_MCP_ORIGINS、CUC_MCP_HEARTBEAT_MS、CUC_MCP_MULTI_TENANT、CUC_MCP_MAX_SESSIONS',
  '公共环境变量：CUC_SERVER_URL、CUC_SERVER_KEY、CUC_MCP_TIMEOUT_MS、CUC_PROFILE'
].join('\n') + '\n';

function parseArgs(argv) {
  const envMode = String(process.env.CUC_MCP_TRANSPORT || 'stdio').toLowerCase();
  if (['stdio', 'http', 'sse', 'streamable', 'streamable-http'].indexOf(envMode) === -1) {
    throw new Error('CUC_MCP_TRANSPORT 只支持 stdio 或 http');
  }
  const options = { mode: envMode === 'stdio' ? 'stdio' : 'http', host: undefined, port: undefined, profile: undefined, multiTenant: undefined };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--http') {
      options.mode = 'http';
    } else if (arg === '--stdio') {
      options.mode = 'stdio';
    } else if (arg === '--multi-tenant') {
      options.multiTenant = true;
    } else if (arg === '--host' || arg === '--port' || arg === '--profile') {
      const value = argv[i + 1];
      if (value === undefined || value.charAt(0) === '-') throw new Error('选项 ' + arg + ' 缺少值');
      if (arg === '--host') options.host = value;
      else if (arg === '--port') options.port = value;
      else options.profile = value;
      i++;
    } else if (arg.indexOf('--host=') === 0) {
      options.host = arg.slice('--host='.length);
    } else if (arg.indexOf('--port=') === 0) {
      options.port = arg.slice('--port='.length);
    } else if (arg.indexOf('--profile=') === 0) {
      options.profile = arg.slice('--profile='.length);
    } else if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '-v' || arg === '--version') {
      options.version = true;
    } else {
      throw new Error('未知参数：' + arg);
    }
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  if (options.version) {
    process.stdout.write(VERSION + '\n');
    return;
  }
  if (options.mode === 'http') {
    startHttp(process.env, { host: options.host, port: options.port, profile: options.profile, multiTenant: options.multiTenant });
    return;
  }
  start(process.env, { profile: options.profile });
}

try {
  main();
} catch (error) {
  process.stderr.write('cuc-mcp：' + (error && error.message ? error.message : String(error)) + '\n');
  process.exitCode = 1;
}
