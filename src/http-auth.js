'use strict';

const crypto = require('node:crypto');

function hashKey(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function readKey(req, url, options) {
  const opts = options || {};
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match) return match[1].trim();
  }
  // EventSource 无法自定义请求头，旧版 SSE 客户端可以用 ?key=。
  if (opts.allowQuery && url) {
    const query = url.searchParams.get('key');
    if (query) return query.trim();
  }
  return '';
}

function matchesKey(provided, expectedKey) {
  if (!provided || !expectedKey) return false;
  return crypto.timingSafeEqual(hashKey(provided), hashKey(expectedKey));
}

function authorize(req, url, expectedKey, options) {
  return matchesKey(readKey(req, url, options), expectedKey);
}

module.exports = { hashKey, readKey, matchesKey, authorize };
