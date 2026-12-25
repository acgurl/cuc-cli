'use strict';

const { HttpClient, isLoginHtml, parseJsonBody } = require('./http');
const { CUCError, CODES, authRequired } = require('./errors');
const { SSO, CAS_LOGIN } = require('./auth/cas');
const { SSO_EXPIRED_MESSAGE } = require('./auth/refresh');
const { decodeHtmlEntities } = require('./util');
const {
  normalizeIdentityQrInfo,
  normalizeIdentityQrCode
} = require('./normalize');

const PAGE_URL = SSO + '/authserver/identityQrCode/getExIdentityQrCode.do';
const DEFAULT_PHOTO_PATH = '/authserver/identityQrCode/getExIdentityQrCodePhoto.htl';
const LOGIN_URL = CAS_LOGIN + '?service=' + encodeURIComponent(PAGE_URL);

function isCasLoginUrl(url) {
  return /\/authserver\/login(?:\b|[?#])/i.test(String(url || ''));
}

function isAuthResponse(status, url, html) {
  return status === 401 || status === 403 || isCasLoginUrl(url) || isLoginHtml(html);
}

function extractVueString(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('^[ \\t]*' + escaped + '\\s*:\\s*([\'"])((?:\\\\.|(?!\\1)[^\\\\\\r\\n])*)\\1', 'm');
  const match = pattern.exec(html || '');
  if (!match) return null;
  return match[2]
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function parseTabList(raw) {
  if (!raw) return [];
  const decoded = decodeHtmlEntities(raw).trim();
  if (!decoded) return [];
  let parsed;
  try {
    parsed = JSON.parse(decoded);
  } catch (error) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '无法解析校园身份二维码场景配置（JSON 格式无效）');
  }
  if (!Array.isArray(parsed)) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码场景配置格式异常');
  }
  return parsed;
}

function parseIdentityQrPage(html) {
  const enable = extractVueString(html, 'enable');
  const userName = extractVueString(html, 'userName');
  const userId = extractVueString(html, 'userId');
  const userOrg = extractVueString(html, 'userOrg');
  const categoryName = extractVueString(html, 'categoryName');
  const sex = extractVueString(html, 'sex');
  const helpDesc = extractVueString(html, 'helpDesc');
  const configDesc = extractVueString(html, 'configDesc');
  const contextPathHtl = extractVueString(html, 'contextPathHtl');
  const usageLogEnable = extractVueString(html, 'usageLogEnable');
  const tabListRaw = extractVueString(html, 'tabList');

  if (enable === null && tabListRaw === null && userId === null) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '无法解析校园身份二维码页面，上游页面可能已改版');
  }

  return {
    enabled: enable === '1',
    userName: userName,
    userId: userId,
    userOrg: userOrg,
    categoryName: categoryName,
    sex: sex,
    helpDesc: helpDesc,
    configDesc: configDesc,
    photoPath: contextPathHtl || DEFAULT_PHOTO_PATH,
    usageLogEnabled: usageLogEnable === '1',
    tabList: parseTabList(tabListRaw)
  };
}

function parseDataUrl(value) {
  if (typeof value !== 'string') return null;
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(value.trim());
  if (!match) return null;
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64 || base64.toLowerCase() === 'null') return null;
  return {
    mimeType: match[1].toLowerCase(),
    base64: base64
  };
}

function resolveScene(scenes, query) {
  if (!Array.isArray(scenes) || !scenes.length) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '未找到可用的校园身份二维码场景');
  }
  const text = query === undefined || query === null ? '' : String(query).trim();
  if (!text) {
    return scenes.find(function (item) { return item && item.status === 1; }) || scenes[0];
  }

  const lower = text.toLowerCase();
  const byId = scenes.find(function (item) { return item && item.id === text; });
  if (byId) return byId;

  const byExactName = scenes.find(function (item) {
    return item && (
      (item.name && item.name.toLowerCase() === lower) ||
      (item.type && item.type.toLowerCase() === lower)
    );
  });
  if (byExactName) return byExactName;

  const byPartial = scenes.find(function (item) {
    if (!item) return false;
    if (item.name && item.name.toLowerCase().indexOf(lower) !== -1) return true;
    if (item.description && item.description.toLowerCase().indexOf(lower) !== -1) return true;
    return Array.isArray(item.descriptions) && item.descriptions.some(function (desc) {
      return String(desc).toLowerCase().indexOf(lower) !== -1;
    });
  });
  if (byPartial) return byPartial;

  const available = scenes.map(function (item) {
    return (item.name || item.type || '未命名') + '(' + (item.id || '-') + ')';
  }).join('、');
  throw new CUCError(CODES.INVALID_PARAM, '未找到匹配的二维码场景：' + text + '。可选场景：' + available);
}

class IdentityQrCodeClient {
  constructor(jarOrOptions, maybeOptions) {
    let opts = {};
    if (jarOrOptions && typeof jarOrOptions === 'object' && ('jar' in jarOrOptions || 'http' in jarOrOptions || 'onJarChange' in jarOrOptions)) {
      opts = jarOrOptions;
    } else {
      opts = Object.assign({}, maybeOptions || {}, { jar: jarOrOptions || null });
    }
    this.jar = opts.jar || null;
    this.onJarChange = typeof opts.onJarChange === 'function' ? opts.onJarChange : function () {};
    this.http = opts.http || new HttpClient({ jar: this.jar });
  }

  async fetchPage() {
    if (!this.jar && !this.http) throw authRequired(LOGIN_URL, SSO_EXPIRED_MESSAGE);
    const page = await this.http.getPage(PAGE_URL, { label: '校园身份二维码' });
    if (isAuthResponse(page.status, page.url, page.html)) {
      throw authRequired(LOGIN_URL, SSO_EXPIRED_MESSAGE);
    }
    if (page.status !== 200) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码页面返回 HTTP ' + page.status);
    }
    this.onJarChange();
    return parseIdentityQrPage(page.html);
  }

  async info() {
    const parsed = await this.fetchPage();
    return normalizeIdentityQrInfo(parsed);
  }

  async photo(sceneWid, options) {
    const opts = options || {};
    if (!sceneWid) {
      throw new CUCError(CODES.INVALID_PARAM, '缺少二维码场景 ID（sceneWid）');
    }
    const targetUrl = new URL(opts.photoPath || DEFAULT_PHOTO_PATH, PAGE_URL).href;
    const response = await this.http.request(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Origin: SSO,
        Referer: PAGE_URL
      },
      body: new URLSearchParams({ sceneWid: String(sceneWid) }).toString(),
      label: '校园身份二维码生成'
    });

    if (response.status === 401 || response.status === 403 || isCasLoginUrl(response.url)) {
      await response.text().catch(function () {});
      throw authRequired(LOGIN_URL, SSO_EXPIRED_MESSAGE);
    }

    const text = await response.text();
    if (isLoginHtml(text)) {
      throw authRequired(LOGIN_URL, SSO_EXPIRED_MESSAGE);
    }
    if (response.status !== 200) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码生成接口返回 HTTP ' + response.status);
    }

    const json = parseJsonBody(text, {
      label: '校园身份二维码',
      emptyMessage: '校园身份二维码接口返回空响应',
      invalidMessage: '校园身份二维码接口返回了非 JSON 响应'
    });

    const errcode = json && json.errcode !== undefined && json.errcode !== null ? String(json.errcode) : '';
    if (errcode === '0') {
      const parsedImage = parseDataUrl(json.qrCodeImageBase64);
      if (!parsedImage) {
        throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码图片数据格式异常');
      }
      return {
        mimeType: parsedImage.mimeType,
        base64: parsedImage.base64,
        validTime: json.validTime
      };
    }

    if (errcode === '666') {
      throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码生成失败（上游返回 errcode=666，场景可能无效或暂不可用）');
    }

    if (!opts.verifiedSession) {
      throw authRequired(LOGIN_URL, SSO_EXPIRED_MESSAGE);
    }
    throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码接口返回错误码 ' + (errcode || 'unknown'));
  }

  async qrCode(options) {
    const opts = options || {};
    const parsed = await this.fetchPage();
    const info = normalizeIdentityQrInfo(parsed);
    if (!info.enabled) {
      throw new CUCError(CODES.UPSTREAM_ERROR, '校园身份二维码未启用或链接已失效');
    }
    const scene = resolveScene(info.scenes, opts.scene);
    const photo = await this.photo(scene.id, {
      photoPath: parsed.photoPath,
      verifiedSession: true
    });
    return normalizeIdentityQrCode(info, scene, photo, opts.now);
  }
}

module.exports = {
  PAGE_URL,
  DEFAULT_PHOTO_PATH,
  LOGIN_URL,
  extractVueString,
  parseIdentityQrPage,
  parseDataUrl,
  resolveScene,
  IdentityQrCodeClient
};
