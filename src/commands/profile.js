'use strict';

const Out = require('../output');
const { CUCError, CODES } = require('../errors');
const {
  getActiveProfile,
  currentProfile,
  createProfile,
  setActiveProfile,
  deleteProfile,
  renameProfile,
  listProfiles
} = require('../store');
const { pickSubcommand } = require('./helpers');

const PROFILE_USAGE = [
  '  cuc profile list [--json]            列出所有用户配置及登录态摘要',
  '  cuc profile current [--json]         查看当前生效的配置名',
  '  cuc profile create <名称> [--json]   创建新的用户配置',
  '  cuc profile use <名称> [--json]      切换默认激活的用户配置',
  '  cuc profile rename <旧名> <新名>     重命名用户配置',
  '  cuc profile delete <名称> [--json]   删除用户配置及其本地凭据'
];

function profileHelpText() {
  return ['多用户配置管理命令：'].concat(PROFILE_USAGE).join('\n') + '\n';
}

function statusTag(item) {
  if (item.active && item.current) return '激活/当前';
  if (item.active) return '激活';
  if (item.current) return '当前';
  return '-';
}

function sitesText(item) {
  if (item.corrupted) return '部分损坏';
  const enabled = ['mail', 'net', 'opac'].filter(function (key) {
    return item.sites && item.sites[key];
  });
  return enabled.length ? enabled.join(', ') : '-';
}

function profileList(positionals, flags) {
  const active = getActiveProfile();
  const current = currentProfile();
  const profiles = listProfiles();
  if (flags.json) {
    return Out.printJson({
      active: active,
      current: current,
      profiles: profiles
    });
  }

  Out.printTitle('用户配置列表');
  Out.printTable(
    ['配置名', '状态', '统一认证', '来源', '更新时间', '子站点'],
    profiles.map(function (item) {
      return [
        item.name,
        statusTag(item),
        item.loggedIn ? Out.green('已保存') : Out.red('未登录'),
        item.source || '-',
        item.updatedAt || '-',
        sitesText(item)
      ];
    })
  );
}

function profileCurrent(positionals, flags) {
  const active = getActiveProfile();
  const current = currentProfile();
  const payload = {
    active: active,
    current: current,
    overridden: active !== current
  };
  if (flags.json) return Out.printJson(payload);

  Out.printTitle('当前用户配置');
  Out.printKeyValues([
    ['当前生效', current],
    ['默认激活', active],
    ['临时覆盖', payload.overridden ? '是（--profile / CUC_PROFILE）' : '否']
  ]);
}

function profileCreate(positionals, flags) {
  const name = positionals[2];
  if (!name) {
    throw new CUCError(CODES.INVALID_PARAM, '缺少配置名称，用法：cuc profile create <名称>');
  }
  const created = createProfile(name);
  const payload = { created: true, name: created.name, active: created.active };
  if (flags.json) return Out.printJson(payload);
  Out.printSuccess('已创建配置：' + created.name + '（可运行 cuc login --profile ' + created.name + ' 登录）');
}

function profileUse(positionals, flags) {
  const name = positionals[2];
  if (!name) {
    throw new CUCError(CODES.INVALID_PARAM, '缺少配置名称，用法：cuc profile use <名称>');
  }
  const active = setActiveProfile(name);
  const payload = { switched: true, active: active };
  if (flags.json) return Out.printJson(payload);
  Out.printSuccess('已切换默认激活配置为：' + active);
}

function profileDelete(positionals, flags) {
  const name = positionals[2];
  if (!name) {
    throw new CUCError(CODES.INVALID_PARAM, '缺少配置名称，用法：cuc profile delete <名称>');
  }
  const result = deleteProfile(name);
  if (flags.json) return Out.printJson(result);
  Out.printSuccess('已删除配置：' + result.name + '（当前激活配置：' + result.active + '）');
}

function profileRename(positionals, flags) {
  const oldName = positionals[2];
  const newName = positionals[3];
  if (!oldName || !newName) {
    throw new CUCError(CODES.INVALID_PARAM, '用法：cuc profile rename <旧名称> <新名称>');
  }
  const result = renameProfile(oldName, newName);
  if (flags.json) return Out.printJson(result);
  Out.printSuccess('已重命名配置：' + result.from + ' -> ' + result.to + '（当前激活配置：' + result.active + '）');
}

const SUBCOMMANDS = {
  list: profileList,
  ls: profileList,
  current: profileCurrent,
  create: profileCreate,
  use: profileUse,
  switch: profileUse,
  delete: profileDelete,
  rm: profileDelete,
  rename: profileRename,
  mv: profileRename
};

async function handleProfile(positionals, flags) {
  const fn = pickSubcommand(positionals, SUBCOMMANDS, profileHelpText, '配置');
  if (!fn) return;
  return fn(positionals, flags);
}

module.exports = {
  handleProfile,
  PROFILE_USAGE,
  profileHelpText
};
