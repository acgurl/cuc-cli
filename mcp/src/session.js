'use strict';

const crypto = require('node:crypto');

class SessionStore {
  constructor(options) {
    const opts = options || {};
    this.sessions = new Map();
    this.ttlMs = opts.ttlMs || 30 * 60 * 1000;
    this.maxSessions = opts.maxSessions || 1000;
    const self = this;
    this.sweeper = setInterval(function () { self.sweep(); }, opts.sweepMs || 60000);
    if (typeof this.sweeper.unref === 'function') this.sweeper.unref();
  }

  get size() {
    return this.sessions.size;
  }

  create(kind) {
    const now = Date.now();
    return {
      id: crypto.randomUUID(),
      kind: kind,
      createdAt: now,
      lastSeen: now,
      controller: null,
      controllers: new Set(),
      res: null
    };
  }

  add(session) {
    if (this.sessions.size >= this.maxSessions) {
      this.sweep();
    }
    while (this.sessions.size >= this.maxSessions) {
      let oldest = null;
      for (const candidate of this.sessions.values()) {
        if (candidate.kind === 'sse') continue;
        if (!oldest || candidate.lastSeen < oldest.lastSeen) oldest = candidate;
      }
      if (!oldest) oldest = this.sessions.values().next().value;
      if (!oldest) break;
      this.close(oldest);
    }
    this.sessions.set(session.id, session);
    return session;
  }

  get(id) {
    return this.sessions.get(id);
  }

  getByKind(id, kind) {
    const session = this.sessions.get(id);
    return session && session.kind === kind ? session : null;
  }

  touch(session) {
    session.lastSeen = Date.now();
  }

  close(session) {
    if (!session) return;
    if (session.controller) session.controller.abort();
    for (const controller of session.controllers) controller.abort();
    if (session.res && !session.res.destroyed) session.res.end();
    this.sessions.delete(session.id);
  }

  sweep(now) {
    const time = now || Date.now();
    for (const session of this.sessions.values()) {
      // 旧版 SSE 会话与连接同生命周期，不按空闲时间清理。
      if (session.kind === 'sse') continue;
      if (time - session.lastSeen > this.ttlMs) this.close(session);
    }
  }

  closeAll() {
    for (const session of Array.from(this.sessions.values())) this.close(session);
  }

  stop() {
    clearInterval(this.sweeper);
  }
}

module.exports = { SessionStore };
