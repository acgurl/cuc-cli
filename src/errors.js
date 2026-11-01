'use strict';

const CODES = {
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  AUTH_FAILED: 'AUTH_FAILED',
  INVALID_PARAM: 'INVALID_PARAM',
  TIMEOUT: 'TIMEOUT',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  CONTEXT_MISSING: 'CONTEXT_MISSING',
  UNSUPPORTED: 'UNSUPPORTED',
  CANCELLED: 'CANCELLED',
  INTERNAL: 'INTERNAL'
};

class CUCError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CUCError';
    this.code = code;
    this.details = details || null;
  }
}

function authRequired(loginUrl, message) {
  return new CUCError(
    CODES.AUTH_REQUIRED,
    message || '未登录或登录已过期，请先运行 cuc login 或 cuc login --web',
    loginUrl ? { loginUrl } : null
  );
}

function networkError(error, label) {
  if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return new CUCError(CODES.TIMEOUT, (label || '请求') + '超时，请检查网络后重试');
  }
  return new CUCError(CODES.UPSTREAM_ERROR, (label || '请求') + '失败：' + (error && error.message ? error.message : String(error)));
}

// 可选数据读取失败时降级，但统一认证失效必须向上抛出，提示用户重新登录。
function rethrowIfAuth(error) {
  if (error && error.code === CODES.AUTH_REQUIRED) throw error;
}

function upstreamMessage(message) {
  if (!message) return '';
  if (typeof message === 'string') return message;
  if (message.detail) return String(message.detail);
  try {
    return JSON.stringify(message);
  } catch (error) {
    return String(message);
  }
}

function exitCodeFor(error) {
  if (!error) return 1;
  if (error.code === CODES.AUTH_REQUIRED || error.code === CODES.AUTH_FAILED) return 2;
  if (error.code === CODES.CANCELLED) return 130;
  if (error.code === CODES.TIMEOUT || error.code === CODES.UPSTREAM_ERROR) return 3;
  return 1;
}

module.exports = { CUCError, CODES, authRequired, networkError, rethrowIfAuth, upstreamMessage, exitCodeFor };
