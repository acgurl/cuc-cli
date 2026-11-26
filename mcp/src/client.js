'use strict';

const CANCEL_CODE = -32800;

function cancelledError() {
  const error = new Error('请求已取消');
  error.cancelled = true;
  error.rpcCode = CANCEL_CODE;
  return error;
}

function createClient(config) {
  const base = String(config.url || '').replace(/\/+$/, '');
  const timeout = config.timeout || 90000;
  const defaultProfile = config.profile || null;

  return async function request(path, query, options) {
    const opts = options || {};
    const url = new URL(base + path);
    Object.keys(query || {}).forEach(function (name) {
      const value = query[name];
      if (value === undefined || value === null || value === '') return;
      if (typeof value === 'boolean') {
        if (value) url.searchParams.set(name, '1');
        return;
      }
      url.searchParams.set(name, String(value));
    });

    const method = String(opts.method || 'GET').toUpperCase();
    const headers = { 'X-API-Key': config.key, Accept: 'application/json' };
    const effectiveProfile = opts.profile || defaultProfile;
    if (effectiveProfile && !(query && query.profile)) {
      headers['X-CUC-Profile'] = effectiveProfile;
    }
    let requestBody;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      requestBody = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }

    const timeoutSignal = AbortSignal.timeout(timeout);
    const signal = opts.signal ? AbortSignal.any([timeoutSignal, opts.signal]) : timeoutSignal;

    let response;
    try {
      response = await fetch(url, {
        method: method,
        headers: headers,
        body: requestBody,
        signal: signal
      });
    } catch (error) {
      if (opts.signal && opts.signal.aborted) throw cancelledError();
      if (error && error.name === 'TimeoutError') {
        throw new Error('请求 cuc 服务超时（' + timeout + 'ms）');
      }
      throw new Error('无法连接 cuc 服务 ' + base + '：' + (error && error.message ? error.message : String(error)));
    }

    let text;
    try {
      text = await response.text();
    } catch (error) {
      if (opts.signal && opts.signal.aborted) throw cancelledError();
      if (error && error.name === 'TimeoutError') {
        throw new Error('请求 cuc 服务超时（' + timeout + 'ms）');
      }
      throw error;
    }

    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (error) {
      body = null;
    }

    if (!response.ok) {
      const message = body && body.error ? body.error : 'HTTP ' + response.status;
      const failure = new Error(message);
      failure.status = response.status;
      throw failure;
    }
    if (body === null) throw new Error('cuc 服务返回了非 JSON 响应');
    return body;
  };
}

module.exports = { createClient, cancelledError, CANCEL_CODE };
