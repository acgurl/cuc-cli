'use strict';

const { HttpClient, isLoginHtml } = require('./http');
const { CookieJar } = require('./cookies');
const { CUCError, CODES, authRequired } = require('./errors');
const { isDateString, todayLocal, sleep } = require('./util');
const { withIsolatedPage } = require('./auth/browser');

const ORIGIN = 'https://lemdsys.cuc.edu.cn';
const LAB_PAGE = ORIGIN + '/model/labopen/lablist.html';
const LOGIN = ORIGIN + '/caslogin.aspx';
const DAY_STATES = { 0: 'closed', 1: 'expired', 2: 'restricted', 3: 'login_required', 4: 'safety_required', 10: 'full', 99: 'open' };

function safeSearch(value) {
  const search = String(value || '').trim();
  if (search.length > 80 || !/^[\p{L}\p{N} #().（）_-]*$/u.test(search)) {
    throw new CUCError(CODES.INVALID_PARAM, '实验室名称关键词无效');
  }
  return search;
}
function labId(value) {
  const id = String(value || '');
  if (!/^\d{1,20}$/.test(id)) throw new CUCError(CODES.INVALID_PARAM, '请提供实验室列表返回的编号');
  return id;
}
function monthValue(value) {
  const month = value || todayLocal().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month) || !isDateString(month + '-01')) throw new CUCError(CODES.INVALID_PARAM, '--month 应为 YYYY-MM');
  return month;
}

// Executed in the official page, so raw personal details and submit GUID never leave it.
// Self-contained: serialized as source to CDP; do not reference outer variables.
function projectLabResult(action, data) {
  const text = x => typeof x === 'string' ? x.slice(0, 200) : (typeof x === 'number' ? String(x) : null);
  const number = x => x !== '' && x !== null && x !== undefined && Number.isSafeInteger(Number(x)) && Number(x) >= 0 ? Number(x) : null;
  const date = x => {
    const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s|$)/.exec(String(x));
    return m ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : null;
  };
  if (action === 'GetLabList') {
    if (!data || String(data.code) !== '0' || !Array.isArray(data.data)) throw Error('invalid lab list');
    return { total: number(data.count), labs: data.data.filter(x => x && /^\d{1,20}$/.test(String(x.SYSBH))).map(x => ({
      id: String(x.SYSBH), name: text(x.SYSMC), room: text(x.houseno), department: text(x.SSBMMC), openEnabled: ['0','1'].includes(String(x.ISOPEN)) ? String(x.ISOPEN) === '1' : null
    })) };
  }
  if (action === 'GetLabOpenMonth') {
    if (!Array.isArray(data)) throw Error('invalid lab calendar');
    return data.filter(x => x && date(x.date)).map(x => ({
      date: date(x.date), state: /^\d{1,3}$/.test(String(x.state)) ? String(x.state) : null, bookingCount: number(x.preCount), courseCount: Array.isArray(x.pk) ? x.pk.length : null
    }));
  }
  if (action === 'GetLabOpenTime') {
    if (!data || !Array.isArray(data.time) || !Array.isArray(data.zw)) throw Error('invalid lab slots');
    // Only count selected/occupied seats using the same state 1 rules as official UI.
    const seatIds = data.zw.map(x => x && x.id != null ? String(x.id) : null);
    const capacity = seatIds.length;
    return { capacity, slots: data.time.map(t => {
      const state = /^\d{1,3}$/.test(String(t.state)) ? String(t.state) : null;
      let availableSeats = null;
      if (state === '1' && seatIds.every(x => x !== null) && new Set(seatIds).size === capacity && Array.isArray(t.zw) && Array.isArray(t.yyinfo)) {
        const allowed = t.zw.map(String);
        const occupied = t.yyinfo.map(x => x && x.yyzw != null ? String(x.yyzw) : null);
        if (occupied.every(x => x !== null)) {
          availableSeats = seatIds.filter(id => (!allowed.length || allowed[0] === '0' || allowed.includes(id)) && !occupied.includes('0') && !occupied.includes(id)).length;
        }
      } else if (state === '0') availableSeats = 0;
      // Course state can allow individual bookings in some lab configurations.
      // Do not claim it is fully blocked unless the course occupies all seats.
      else if (state === '2' && (String(data.sfqypkyy) !== '1' || number(t.pkcount) >= capacity && number(t.pkcount) !== null)) availableSeats = 0;
      return { start: /^\d{1,2}:\d{2}$/.test(String(t.startHour)) ? String(t.startHour) : null, end: /^\d{1,2}:\d{2}$/.test(String(t.endHour)) ? String(t.endHour) : null, state, availableSeats };
    }) };
  }
  throw Error('unsupported lab action');
}


// Run inside the official lab list page. The upstream wrapper attaches its UI token
// and encodes the request; no credentials or static transmission key are exported.
async function queryLabPage(origin, name, params, project) {
  if (location.origin !== origin || !['GetLabList', 'GetLabOpenMonth', 'GetLabOpenTime'].includes(name)) throw Error('unexpected lab query');
  const lang = String(window.lang || '');
  if (!/^[\w-]*$/.test(lang)) throw Error('invalid language');
  const body = name === 'GetLabList' ? {
    strJson: params.search ? JSON.stringify({ data: [{ SYSMC: params.search }] }) : '',
    page: String(params.page), limit: String(params.size), strOrder: '', kzJson: JSON.stringify({ lang })
  } : { Month: params.date, SYSBH: params.id, lang };
  // The upstream expects this object-like string, not a JSON object.
  const encoded = '{' + Object.entries(body).map(([k, v]) => k + ":'" + v + "'").join(',') + '}';
  const raw = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('query timeout')), 15000);
    window.jQuery.$Post({
      c: 'LabOpen', f: name, type: 'POST', async: true, dataType: 'json',
      contentType: 'application/json', data: JSON.stringify({ DESJson: JsonJiaMi(encoded) }),
      cache: false, timeout: 12000,
      success: value => { clearTimeout(timeout); resolve(value); },
      error: () => { clearTimeout(timeout); reject(Error('query failed')); }
    });
  });
  return project(name, raw);
}

class LabClient {
  constructor(jar, options = {}) {
    this.jar = jar || new CookieJar();
    this.http = options.http || new HttpClient({ jar: this.jar, timeout: 20000 });
    this.withPage = options.withPage || withIsolatedPage;
  }
  async authenticate() {
    const response = await this.http.request(LOGIN, { label: '实验室统一认证' });
    const body = await response.text();
    if (!response.ok || new URL(response.url).hostname !== 'lemdsys.cuc.edu.cn' || isLoginHtml(body)) {
      throw authRequired(LOGIN, '实验室预约查询需要统一认证，请重新执行 cuc login');
    }
  }
  async run(authenticated, action) {
    if (authenticated) await this.authenticate();
    const cookies = this.jar.toJSON().filter(c => c.domain === 'lemdsys.cuc.edu.cn').map(c => ({
      name: c.name, value: c.value, url: ORIGIN + '/', path: c.path, secure: c.secure, httpOnly: c.httpOnly
    }));
    return this.withPage(LAB_PAGE, cookies, async page => {
      async function evaluate(expression) {
        const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails || !r.result) throw new CUCError(CODES.UPSTREAM_ERROR, '实验室页面查询失败');
        return r.result.value;
      }
      const deadline = Date.now() + 20000;
      let ready = false;
      while (Date.now() < deadline) {
        ready = await evaluate("location.origin === '" + ORIGIN + "' && location.pathname.toLowerCase() === '/model/labopen/lablist.html' && document.readyState === 'complete' && typeof JsonJiaMi === 'function' && typeof window.jQuery?.$Post === 'function'");
        if (ready) break;
        await sleep(250);
      }
      if (!ready) throw new CUCError(CODES.TIMEOUT, '实验室公开页面加载超时');
      const rpc = async (name, params) => {
        if (!['GetLabList', 'GetLabOpenMonth', 'GetLabOpenTime'].includes(name)) throw new CUCError(CODES.INVALID_PARAM, '仅支持实验室只读操作');
        // Use the site's own RPC wrapper (including its normal UI token and encryption).
        // String interpolation uses JSON.stringify on validated values, never executable user input.
        const expr = '(' + queryLabPage.toString() + ')(' + [ORIGIN, name, params].map(value => JSON.stringify(value)).join(',') + ',' + projectLabResult.toString() + ')';
        return evaluate(expr);
      };
      return action(rpc);
    });
  }
  async list(options = {}) {
    const search = safeSearch(options.search), page = Number(options.page || 1), size = Number(options.size || 20);
    if (!Number.isInteger(page) || page < 1 || page > 10000 || !Number.isInteger(size) || size < 1 || size > 50) throw new CUCError(CODES.INVALID_PARAM, '页码或每页条数无效');
    const result = await this.run(false, rpc => rpc('GetLabList', { search, page, size }));
    return { page, size, ...result };
  }
  async readMonth(rpc, id, month) {
    const rows = await rpc('GetLabOpenMonth', { id, date: month + '-01' });
    return rows.filter(x => x.date.startsWith(month + '-')).map(x => ({
      ...x, status: DAY_STATES[x.state] || 'unknown'
    }));
  }
  async calendar(id, month) {
    id = labId(id); month = monthValue(month);
    return this.run(true, async rpc => ({ id, month, days: await this.readMonth(rpc, id, month) }));
  }
  async slots(id, date) {
    id = labId(id); date = date || todayLocal();
    if (!isDateString(date)) throw new CUCError(CODES.INVALID_PARAM, '--date 应为 YYYY-MM-DD');
    return this.run(true, async rpc => {
      const day = (await this.readMonth(rpc, id, date.slice(0, 7))).find(x => x.date === date);
      if (!day) throw new CUCError(CODES.UPSTREAM_ERROR, '实验室日历未返回指定日期');
      // Respect the same eligibility check as the official calendar click handler.
      if (day.status !== 'open') return { id, date, status: day.status, capacity: null, slots: [] };
      const result = await rpc('GetLabOpenTime', { id, date });
      return { id, date, status: 'open', capacity: result.capacity, slots: result.slots.map(x => ({
        ...x, status: x.state === '1' ? (x.availableSeats === null ? 'unknown' : x.availableSeats === 0 ? 'full' : 'open') : x.state === '2' ? 'course' : x.state === '0' ? 'unavailable' : 'unknown'
      })) };
    });
  }
}
module.exports = { LabClient, projectLabResult };
