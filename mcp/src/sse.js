'use strict';

function sseHead(res, extraHeaders) {
  res.writeHead(200, Object.assign({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  }, extraHeaders || {}));
}

function sendEvent(res, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write('event: message\ndata: ' + JSON.stringify(payload) + '\n\n');
}

function sendComment(res, text) {
  if (res.writableEnded || res.destroyed) return;
  res.write(': ' + text + '\n\n');
}

function beginStream(res, headers, beforeConnected) {
  sseHead(res, headers);
  if (typeof beforeConnected === 'function') beforeConnected(res);
  sendComment(res, 'connected');
}

function startHeartbeat(res, onTick, intervalMs) {
  const timer = setInterval(function () {
    if (typeof onTick === 'function') onTick();
    sendComment(res, 'ping');
  }, intervalMs || 15000);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}

function stopHeartbeat(timer) {
  if (timer) clearInterval(timer);
}

module.exports = { sseHead, sendEvent, sendComment, beginStream, startHeartbeat, stopHeartbeat };
