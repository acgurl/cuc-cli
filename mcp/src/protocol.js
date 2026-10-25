'use strict';

const LATEST_PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
// 2024-11-05 属于旧版 HTTP+SSE 传输，Streamable HTTP 从 2025-03-26 起才支持。
const STREAMABLE_HTTP_VERSIONS = ['2025-06-18', '2025-03-26'];

function rpcError(code, message) {
  const error = new Error(message);
  error.rpcCode = code;
  return error;
}

function negotiateProtocolVersion(requested) {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.indexOf(requested) !== -1) {
    return requested;
  }
  return LATEST_PROTOCOL_VERSION;
}

function createMessageHandler(options) {
  const opts = options || {};
  const listTools = opts.listTools;
  const callTool = opts.callTool;
  const onNotification = opts.onNotification;
  const serverInfo = opts.serverInfo || { name: 'cuc-cli-mcp', version: '0.0.0' };
  const instructions = opts.instructions || '';

  return async function handle(message, context) {
    const ctx = Object.assign({ emit: function () {} }, context || {});

    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: message && message.id !== undefined ? message.id : null,
        error: { code: -32600, message: '无效的 JSON-RPC 请求' }
      };
    }

    const hasId = message.id !== undefined && message.id !== null;
    const id = hasId ? message.id : null;

    try {
      let result;
      if (message.method.indexOf('notifications/') === 0) {
        if (typeof onNotification === 'function') await onNotification(message);
        return null;
      }

      switch (message.method) {
        case 'initialize':
          result = {
            protocolVersion: negotiateProtocolVersion(message.params && message.params.protocolVersion),
            capabilities: { tools: { listChanged: false } },
            serverInfo: serverInfo,
            instructions: instructions
          };
          break;
        case 'ping':
          result = {};
          break;
        case 'tools/list':
          result = { tools: listTools() };
          break;
        case 'tools/call': {
          const params = message.params || {};
          if (typeof params.name !== 'string' || !params.name) {
            throw rpcError(-32602, '缺少工具名称');
          }
          const meta = params._meta && typeof params._meta === 'object' ? params._meta : {};
          result = await callTool(params.name, params.arguments || {}, {
            id: id,
            signal: ctx.signal,
            emit: ctx.emit,
            progressToken: meta.progressToken
          });
          break;
        }
        default:
          if (!hasId) return null;
          throw rpcError(-32601, '未知方法：' + message.method);
      }

      if (!hasId) return null;
      return { jsonrpc: '2.0', id: id, result: result };
    } catch (error) {
      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id: id,
        error: {
          code: error.rpcCode || -32603,
          message: error.message || '内部错误'
        }
      };
    }
  };
}

module.exports = {
  createMessageHandler,
  rpcError,
  negotiateProtocolVersion,
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  STREAMABLE_HTTP_VERSIONS
};
