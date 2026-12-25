'use strict';

const VERSION = require('../package.json').version;

const FLAG_PATTERN = /^[a-z][a-z0-9-]*$/;
const TASK_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function invalidArg(message) {
  const error = new Error(message);
  error.rpcCode = -32602;
  return error;
}

const { PARAMS, TOOLS } = require('./catalog');
const TOOL_MAP = new Map(TOOLS.map(function (tool) { return [tool.name, tool]; }));

function buildSchema(tool, options) {
  const multiTenant = Boolean(options && options.multiTenant);
  if (tool.raw) {
    const rawProps = {
      path: { type: 'string', description: '接口路径，例如 /tt/today' },
      query: {
        type: 'object',
        description: '查询参数，键名使用 CLI 选项名，例如 {"date":"2026-10-24"}',
        additionalProperties: { type: ['string', 'number', 'boolean'] }
      }
    };
    if (!multiTenant) rawProps.profile = PARAMS.profile;
    return {
      type: 'object',
      properties: rawProps,
      required: ['path'],
      additionalProperties: false
    };
  }

  if (!tool.actions) {
    const props = multiTenant ? {} : { profile: PARAMS.profile };
    return { type: 'object', properties: props, additionalProperties: false };
  }

  const properties = {
    action: { type: 'string', enum: Object.keys(tool.actions), description: '子命令' }
  };
  const added = new Set();
  Object.keys(tool.actions).forEach(function (action) {
    const spec = tool.actions[action];
    Object.keys(spec).forEach(function (argName) {
      if (added.has(argName)) return;
      added.add(argName);
      const paramKey = spec[argName] === true ? argName : spec[argName];
      const property = Object.assign({}, PARAMS[paramKey]);
      delete property.flag;
      properties[argName] = property;
    });
  });
  if (!tool.profileManage && !multiTenant) {
    properties.profile = PARAMS.profile;
  }

  return { type: 'object', properties: properties, required: ['action'], additionalProperties: false };
}

function listTools(options) {
  const multiTenant = Boolean(options && options.multiTenant);
  return TOOLS.filter(function (tool) {
    return !multiTenant || (!tool.profileManage && !tool.raw && !tool.auth);
  }).map(function (tool) {
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: buildSchema(tool, options)
    };
  });
}

function validateValue(name, def, value) {
  if (def.type === 'boolean') {
    if (typeof value === 'boolean') return value ? true : undefined;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return undefined;
    throw invalidArg(name + ' 应为布尔值');
  }

  if (def.type === 'integer') {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(number)) throw invalidArg(name + ' 应为整数');
    if (def.minimum !== undefined && number < def.minimum) throw invalidArg(name + ' 不能小于 ' + def.minimum);
    if (def.maximum !== undefined && number > def.maximum) throw invalidArg(name + ' 不能大于 ' + def.maximum);
    return number;
  }

  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string') throw invalidArg(name + ' 应为字符串');
  if (def.enum && def.enum.indexOf(text) === -1) throw invalidArg(name + ' 应为：' + def.enum.join(' / '));
  return text;
}

function validateProfileValue(value) {
  if (typeof value !== 'string' || !PROFILE_PATTERN.test(value)) {
    throw invalidArg('profile 格式非法（仅支持字母、数字、下划线和连字符，1-64 位，且需以字母或数字开头）');
  }
  return value;
}

function buildRawRequest(input) {
  if (typeof input.path !== 'string' || !/^\/[A-Za-z0-9_\/-]*$/.test(input.path) || input.path.indexOf('..') !== -1) {
    throw invalidArg('path 必须是以 / 开头的只读接口路径，例如 /tt/today');
  }
  const extra = Object.keys(input).filter(function (key) {
    return key !== 'path' && key !== 'query' && key !== 'profile';
  });
  if (extra.length) throw invalidArg('cuc_request 不支持参数：' + extra.join(', '));

  const query = {};
  if (input.query !== undefined && input.query !== null) {
    if (typeof input.query !== 'object' || Array.isArray(input.query)) throw invalidArg('query 必须是对象');
    Object.keys(input.query).forEach(function (key) {
      if (!FLAG_PATTERN.test(key)) throw invalidArg('非法查询参数：' + key);
      const value = input.query[key];
      if (value === undefined || value === null || value === '') return;
      if (['string', 'number', 'boolean'].indexOf(typeof value) === -1) {
        throw invalidArg('查询参数 ' + key + ' 必须是字符串、数字或布尔值');
      }
      query[key] = value;
    });
  }
  if (input.profile !== undefined && input.profile !== null && input.profile !== '') {
    query.profile = validateProfileValue(input.profile);
  }
  return { path: input.path, query: query };
}

function buildProfileRequest(action, query) {
  if (action === 'list' || action === 'current') {
    return { method: 'GET', path: '/profiles', query: {} };
  }
  const name = validateProfileValue(query.name);
  if (action === 'create') {
    return { method: 'POST', path: '/profiles', query: {}, body: { name: name } };
  }
  if (action === 'use') {
    return { method: 'POST', path: '/profiles/use', query: {}, body: { name: name } };
  }
  return { method: 'DELETE', path: '/profiles/' + name, query: {} };
}

function buildAuthRequest(action, query, rawInput) {
  if (action === 'login') {
    return { method: 'POST', path: '/auth/login/wechat', query: {} };
  }
  if (action === 'logout') {
    return { method: 'POST', path: '/auth/logout', query: {} };
  }
  if (action === 'opac-auth') {
    return { method: 'POST', path: '/auth/lib/book', query: {} };
  }
  if (action === 'opac-logout') {
    return { method: 'POST', path: '/auth/lib/book/logout', query: {} };
  }
  if (action === 'mail-auth') {
    return { method: 'POST', path: '/auth/mail', query: {} };
  }
  if (action === 'mail-logout') {
    return { method: 'POST', path: '/auth/mail/logout', query: {} };
  }
  if (action === 'net-start') {
    return { method: 'POST', path: '/auth/net', query: {} };
  }
  if (action === 'net-logout') {
    return { method: 'POST', path: '/auth/net/logout', query: {} };
  }

  const taskId = query.taskId;
  if (!TASK_ID_PATTERN.test(taskId)) {
    throw invalidArg('taskId 格式非法');
  }

  if (action === 'cancel') {
    return { method: 'DELETE', path: '/auth/login/wechat/' + taskId, query: {} };
  }
  if (action === 'mail-sms') {
    return {
      method: 'POST',
      path: '/auth/mail/' + taskId + '/sms',
      query: {},
      body: { code: query.code }
    };
  }
  if (action === 'net-submit') {
    const body = { password: query.password, verifyCode: query.verifyCode };
    if (query.username !== undefined) body.username = query.username;
    return {
      method: 'POST',
      path: '/auth/net/' + taskId + '/submit',
      query: {},
      body: body
    };
  }
  if (action === 'net-sms') {
    return {
      method: 'POST',
      path: '/auth/net/' + taskId + '/sms',
      query: {},
      body: { smsCode: query.smsCode }
    };
  }
  if (action === 'net-cancel') {
    return { method: 'DELETE', path: '/auth/net/' + taskId, query: {} };
  }

  const pollQuery = {};
  if (rawInput.wait === undefined || rawInput.wait === null || rawInput.wait === '') {
    pollQuery.wait = true;
  } else if (query.wait) {
    pollQuery.wait = true;
  }
  if (query.timeout !== undefined) {
    pollQuery.timeout = query.timeout;
  }
  return { method: 'GET', path: '/auth/login/wechat/' + taskId, query: pollQuery };
}

function buildRequest(name, args, options) {
  const multiTenant = Boolean(options && options.multiTenant);
  const tool = TOOL_MAP.get(name);
  if (!tool) throw invalidArg('未知工具：' + name);
  if (multiTenant && (tool.profileManage || tool.raw || tool.auth)) {
    throw invalidArg('多租户模式下禁用工具：' + name);
  }

  let input;
  if (args === undefined || args === null) input = {};
  else if (typeof args !== 'object' || Array.isArray(args)) throw invalidArg('arguments 必须是对象');
  else input = args;

  if (multiTenant && input.profile !== undefined && input.profile !== null && input.profile !== '') {
    throw invalidArg('多租户模式下不允许通过工具参数指定 profile');
  }

  if (tool.raw) return buildRawRequest(input);

  const path = (tool.auth || tool.profileManage) ? [] : tool.path.slice();
  const query = {};

  if (!tool.actions) {
    const extraKeys = Object.keys(input).filter(function (key) { return key !== 'profile'; });
    if (extraKeys.length) throw invalidArg(tool.name + ' 不接受参数');
    if (input.profile !== undefined && input.profile !== null && input.profile !== '') {
      query.profile = validateProfileValue(input.profile);
    }
    return { path: '/' + path.join('/'), query: query };
  }

  let profile = null;
  if (!tool.profileManage && input.profile !== undefined && input.profile !== null && input.profile !== '') {
    profile = validateProfileValue(input.profile);
  }

  const action = input.action;
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(tool.actions, action)) {
    throw invalidArg('action 应为：' + Object.keys(tool.actions).join(' / '));
  }
  if (!tool.auth && !tool.profileManage) path.push(action);

  const spec = tool.actions[action];
  Object.keys(input).forEach(function (key) {
    if (key === 'action' || (!tool.profileManage && key === 'profile')) return;
    if (!Object.prototype.hasOwnProperty.call(spec, key)) {
      throw invalidArg('action=' + action + ' 不支持参数 ' + key);
    }
  });

  Object.keys(spec).forEach(function (argName) {
    const meta = spec[argName];
    const required = meta === true;
    const paramKey = required ? argName : meta;
    const def = PARAMS[paramKey];
    const value = input[argName];
    if (value === undefined || value === null || value === '') {
      if (required) throw invalidArg('action=' + action + ' 需要参数 ' + argName);
      return;
    }
    const normalized = validateValue(argName, def, value);
    if (normalized === undefined) return;
    query[def.flag || argName] = normalized;
  });

  if (tool.profileManage) return buildProfileRequest(action, query);

  if (tool.auth) {
    const authSpec = buildAuthRequest(action, query, input);
    if (profile) {
      authSpec.query = Object.assign({}, authSpec.query || {}, { profile: profile });
    }
    return authSpec;
  }

  if (profile) query.profile = profile;
  return { path: '/' + path.join('/'), query: query };
}

module.exports = {
  VERSION,
  listTools,
  buildRequest
};
