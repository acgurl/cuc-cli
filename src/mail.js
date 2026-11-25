'use strict';

const { HttpClient, tryParseJson } = require('./http');
const { CookieJar } = require('./cookies');
const { CUCError, CODES, authRequired } = require('./errors');
const { MAIL_SSO_URL, MAIL_AUTH_MESSAGE, ssoMailLogin } = require('./mail-auth');
const Normalize = require('./normalize');

const FOLDER_ALIASES = {
  inbox: 1,
  drafts: 2,
  draft: 2,
  sent: 3,
  trash: 4,
  deleted: 4,
  spam: 5,
  junk: 5
};

const EXPIRED_CODES = new Set(['FA_INVALID_SESSION', 'FA_UNAUTHORIZED', 'FA_SECURITY']);
const SEARCH_BATCH_SIZE = 100;
const SEARCH_MAX_MESSAGES = 1000;

class MailClient {
  constructor(options) {
    const opts = options || {};
    this.jar = opts.jar ? CookieJar.fromJSON(opts.jar.toJSON()) : new CookieJar();
    this.origin = opts.origin || null;
    this.sid = opts.sid || null;
    this.ssoJar = opts.ssoJar || null;
    this.onSessionUpdate = typeof opts.onSessionUpdate === 'function' ? opts.onSessionUpdate : function () {};
    this.ssoLogin = typeof opts.ssoLogin === 'function' ? opts.ssoLogin : ssoMailLogin;
    this.timeout = opts.timeout || 20000;
    this.http = new HttpClient({ jar: this.jar, timeout: this.timeout });
  }

  isSessionExpired(json, status) {
    if (status === 401 || status === 403) return true;
    return !!(json && EXPIRED_CODES.has(json.code));
  }

  async refreshSession() {
    if (!this.ssoJar) {
      throw authRequired(MAIL_SSO_URL, MAIL_AUTH_MESSAGE);
    }
    const result = await this.ssoLogin(this.ssoJar, {
      mailJar: this.jar,
      timeout: this.timeout
    });
    if (!result || result.status !== 'ok' || !result.origin || !result.sid) {
      throw authRequired(MAIL_SSO_URL, MAIL_AUTH_MESSAGE);
    }
    this.origin = result.origin;
    this.sid = result.sid;
    this.jar = result.jar ? CookieJar.fromJSON(result.jar.toJSON()) : this.jar;
    this.http = new HttpClient({ jar: this.jar, timeout: this.timeout });
    this.onSessionUpdate({
      jar: this.jar,
      origin: this.origin,
      sid: this.sid,
      email: result.email || null
    });
    return result;
  }

  async sendRpc(func, payload, label) {
    const url = this.origin + '/js6/s?sid=' + encodeURIComponent(this.sid) + '&func=' + encodeURIComponent(func);
    const response = await this.http.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/x-json',
        Accept: 'text/x-json',
        Origin: this.origin,
        Referer: this.origin + '/js6/main.jsp?sid=' + encodeURIComponent(this.sid)
      },
      body: JSON.stringify(payload || {}),
      label: label || '校内邮箱'
    });
    const text = await response.text();
    const json = tryParseJson(text);
    return { status: response.status, json: json };
  }

  async call(func, payload, label) {
    if (!this.sid || !this.origin) {
      await this.refreshSession();
    }

    let result = await this.sendRpc(func, payload, label);
    if (this.isSessionExpired(result.json, result.status) || result.json === undefined) {
      await this.refreshSession();
      result = await this.sendRpc(func, payload, label);
    }

    if (this.isSessionExpired(result.json, result.status)) {
      throw authRequired(MAIL_SSO_URL, MAIL_AUTH_MESSAGE);
    }

    const json = result.json;
    if (!json || json.code !== 'S_OK') {
      const reason = (json && json.code) ? json.code : ('HTTP ' + result.status);
      throw new CUCError(CODES.UPSTREAM_ERROR, (label || '校内邮箱') + '返回失败（' + reason + '）');
    }
    return json;
  }

  async folders() {
    const res = await this.call('mbox:getAllFolders', { stats: true, threads: false }, '邮箱文件夹');
    const rows = Array.isArray(res.var) ? res.var : [];
    return rows.map(Normalize.normalizeMailFolder);
  }

  async resolveFolder(folderSpec) {
    if (folderSpec === undefined || folderSpec === null || String(folderSpec).trim() === '') {
      return { id: 1, name: '收件箱' };
    }
    const spec = String(folderSpec).trim();
    const list = await this.folders();
    const lower = spec.toLowerCase();

    let targetId = null;
    if (/^\d+$/.test(spec)) {
      targetId = Number(spec);
    } else if (Object.prototype.hasOwnProperty.call(FOLDER_ALIASES, lower)) {
      targetId = FOLDER_ALIASES[lower];
    }

    const matched = list.find(function (folder) {
      if (targetId !== null) return folder.id === targetId;
      return folder.name === spec || (folder.name && folder.name.toLowerCase() === lower);
    });
    if (!matched) {
      throw new CUCError(CODES.INVALID_PARAM, '未找到邮箱文件夹：' + spec);
    }
    return matched;
  }

  async unread() {
    const folders = await this.folders();
    const inbox = folders.find(function (f) { return f.id === 1; }) || null;
    const totalUnread = folders.reduce(function (sum, f) { return sum + (f.unread || 0); }, 0);
    return {
      totalUnread: totalUnread,
      inboxUnread: inbox && inbox.unread !== null ? inbox.unread : 0,
      inboxTotal: inbox && inbox.total !== null ? inbox.total : 0,
      folders: folders
    };
  }

  async list(options) {
    const opts = options || {};
    const folder = await this.resolveFolder(opts.folder);
    const page = opts.page || 1;
    const size = opts.size || 20;
    const unreadOnly = !!opts.unread;
    const search = opts.search ? String(opts.search).trim() : '';
    const all = !!opts.all;

    const basePayload = {
      fid: folder.id,
      order: 'date',
      desc: true,
      returnTotal: true,
      topFirst: true
    };
    if (unreadOnly) {
      basePayload.filter = { flags: { read: false } };
    }

    if (!search && !all) {
      const start = (page - 1) * size;
      const res = await this.call('mbox:listMessages', Object.assign({}, basePayload, {
        start: start,
        limit: size
      }), '邮件列表');
      const items = (Array.isArray(res.var) ? res.var : []).map(Normalize.normalizeMailSummary);
      const total = typeof res.total === 'number' ? res.total : items.length;
      return {
        folder: { id: folder.id, name: folder.name },
        unreadOnly: unreadOnly,
        search: null,
        page: page,
        size: size,
        total: total,
        totalPages: size > 0 ? Math.ceil(total / size) : 0,
        items: items
      };
    }

    const collected = [];
    let upstreamTotal = null;
    let fetchedPages = 0;
    let start = 0;
    while (start < SEARCH_MAX_MESSAGES) {
      const res = await this.call('mbox:listMessages', Object.assign({}, basePayload, {
        start: start,
        limit: SEARCH_BATCH_SIZE
      }), '邮件列表');
      const batch = (Array.isArray(res.var) ? res.var : []).map(Normalize.normalizeMailSummary);
      if (typeof res.total === 'number') upstreamTotal = res.total;
      fetchedPages++;
      collected.push.apply(collected, batch);
      start += batch.length;
      if (!batch.length || (upstreamTotal !== null && collected.length >= upstreamTotal)) {
        break;
      }
    }

    let filtered = collected;
    if (search) {
      const needle = search.toLowerCase();
      filtered = collected.filter(function (item) {
        const hay = [
          item.subject || '',
          item.from || '',
          (item.to || []).join(' ')
        ].join('\n').toLowerCase();
        return hay.indexOf(needle) !== -1;
      });
    }

    const total = filtered.length;
    const totalPages = size > 0 ? Math.ceil(total / size) : 0;
    const items = all ? filtered : filtered.slice((page - 1) * size, page * size);
    const out = {
      folder: { id: folder.id, name: folder.name },
      unreadOnly: unreadOnly,
      search: search || null,
      page: all ? 1 : page,
      size: size,
      total: total,
      totalPages: totalPages,
      items: items
    };
    if (all) out.fetchedPages = fetchedPages;
    return out;
  }

  async show(id) {
    const mailId = String(id || '').trim();
    if (!mailId) {
      throw new CUCError(CODES.INVALID_PARAM, '请提供邮件 ID');
    }
    const res = await this.call('mbox:readMessage', {
      id: mailId,
      mode: 'both',
      markRead: false,
      autoName: true,
      returnImageInfo: true
    }, '邮件正文');
    if (!res.var || typeof res.var !== 'object') {
      throw new CUCError(CODES.UPSTREAM_ERROR, '未返回有效的邮件正文');
    }
    return Normalize.normalizeMailDetail(Object.assign({ id: mailId }, res.var));
  }
}

module.exports = {
  MailClient,
  FOLDER_ALIASES
};
