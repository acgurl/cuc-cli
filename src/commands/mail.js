'use strict';

const Out = require('../output');
const { CUCError, CODES, authRequired } = require('../errors');
const { loadSession, loadMailSession, saveMailSession, clearMailSession, mailPath } = require('../store');
const { MAIL_SSO_URL, MAIL_AUTH_MESSAGE, authMailWithSso, authMailWithBrowser } = require('../mail-auth');
const { MailClient } = require('../mail');
const { parseIntegerFlag, requireId, pageSummary, pickSubcommand } = require('./helpers');

const MAIL_USAGE = [
  '  cuc mail auth [--web] [--headless|--show] [--cdp-url URL] [--no-open] [--keep]',
  '                                             校内邮箱认证（复用统一认证；开启短信验证时默认终端验证）',
  '  cuc mail logout                            清除校内邮箱本地会话',
  '  cuc mail status                            查看校内邮箱认证状态',
  '  cuc mail unread                            查看未读邮件数与各文件夹未读统计',
  '  cuc mail folders                           查看邮箱文件夹列表',
  '  cuc mail list [--folder NAME|ID] [--unread] [--search TEXT] [--page N] [--size N] [--all]',
  '                                             收件箱或指定文件夹邮件列表（默认收件箱）',
  '  cuc mail show ID                           只读查看邮件正文与附件（不会标记已读）'
];

function mailHelpText() {
  return ['校内邮箱命令（mail.cuc.edu.cn / 网易企业邮）：'].concat(MAIL_USAGE).join('\n') + '\n';
}

function wantsBrowserMailAuth(flags) {
  const f = flags || {};
  return !!(f.web || f.headless || f.show || f.keep || f['cdp-url'] || f['no-open']);
}

function formatBytes(value) {
  const n = Number(value);
  if (!isFinite(n)) return '-';
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB'];
  let size = n / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return (size >= 10 ? size.toFixed(0) : size.toFixed(1)) + ' ' + units[index];
}

function createMailClient() {
  const mailSession = loadMailSession();
  const ssoSession = loadSession();
  if (!mailSession && !ssoSession) {
    throw authRequired(MAIL_SSO_URL, MAIL_AUTH_MESSAGE);
  }
  return new MailClient({
    jar: mailSession ? mailSession.jar : null,
    origin: mailSession ? mailSession.origin : null,
    sid: mailSession ? mailSession.sid : null,
    ssoJar: ssoSession ? ssoSession.jar : null,
    onSessionUpdate: function (next) {
      saveMailSession(next.jar, {
        source: (mailSession && mailSession.source) || 'sso',
        email: next.email || (mailSession && mailSession.email) || null,
        origin: next.origin,
        sid: next.sid
      });
    }
  });
}

async function mailAuth(flags) {
  if (flags.headless && flags.show) {
    throw new CUCError(CODES.INVALID_PARAM, '--headless 与 --show 不能同时使用');
  }
  const result = wantsBrowserMailAuth(flags)
    ? await authMailWithBrowser({
      keep: !!flags.keep,
      headless: !!flags.headless,
      show: !!flags.show,
      noOpen: !!flags['no-open'],
      cdpUrl: flags['cdp-url'],
      onStatus: Out.printStatus
    })
    : await authMailWithSso({
      onStatus: Out.printStatus
    });

  const saved = loadMailSession();
  const payload = {
    loggedIn: true,
    source: result.source,
    email: saved ? saved.email : null,
    origin: result.origin || null,
    hasSid: !!result.sid,
    updatedAt: saved ? saved.updatedAt : null
  };

  if (flags.json) {
    return Out.printJson(payload);
  }

  Out.printSuccess('校内邮箱认证成功，会话已保存到 ' + mailPath());
  Out.printKeyValues([
    ['认证方式', result.source],
    ['邮箱', Out.orDash(payload.email)],
    ['站点', Out.orDash(payload.origin)],
    ['SID', payload.hasSid ? '已获取' : '未获取（将通过 Cookie 续期）']
  ]);
  if (result.kept) Out.printStatus('按要求保留浏览器窗口');
}

function mailLogout(flags) {
  const removed = clearMailSession();
  if (flags && flags.json) {
    return Out.printJson({ loggedIn: false, removed: removed });
  }
  Out.printSuccess(removed ? '校内邮箱本地会话已清除' : '当前没有保存的校内邮箱会话');
}

function mailStatus(flags) {
  const session = loadMailSession();
  const payload = session
    ? {
      loggedIn: true,
      source: session.source,
      email: session.email,
      origin: session.origin,
      hasSid: !!session.sid,
      updatedAt: session.updatedAt
    }
    : {
      loggedIn: false,
      source: null,
      email: null,
      origin: null,
      hasSid: false,
      updatedAt: null
    };

  if (flags && flags.json) {
    return Out.printJson(payload);
  }

  Out.printTitle('校内邮箱会话状态');
  if (!payload.loggedIn) {
    Out.printKeyValues([['状态', '未认证（运行 cuc mail auth 完成认证）']]);
    return;
  }
  Out.printKeyValues([
    ['状态', '已保存'],
    ['认证方式', Out.orDash(payload.source)],
    ['邮箱', Out.orDash(payload.email)],
    ['站点', Out.orDash(payload.origin)],
    ['SID', payload.hasSid ? '已获取' : '未获取'],
    ['更新时间', Out.orDash(payload.updatedAt)]
  ]);
}

function printFolderTable(folders) {
  Out.printTable(
    ['ID', '文件夹', '未读', '总数', '占用'],
    folders.map(function (folder) {
      return [
        folder.id === null ? '-' : folder.id,
        folder.name || '-',
        folder.unread === null ? '-' : folder.unread,
        folder.total === null ? '-' : folder.total,
        formatBytes(folder.size)
      ];
    }),
    { aligns: ['right', 'left', 'right', 'right', 'right'] }
  );
}

async function mailUnread(flags) {
  const data = await createMailClient().unread();
  if (flags && flags.json) return Out.printJson(data);

  Out.printTitle('校内邮箱 · 未读统计');
  Out.printKeyValues([
    ['收件箱未读', String(data.inboxUnread)],
    ['收件箱总数', String(data.inboxTotal)],
    ['全部未读', String(data.totalUnread)]
  ]);
  Out.printSection('文件夹');
  printFolderTable(data.folders);
}

async function mailFolders(flags) {
  const items = await createMailClient().folders();
  if (flags && flags.json) return Out.printJson({ items: items });

  Out.printTitle('校内邮箱 · 文件夹');
  printFolderTable(items);
}

async function mailList(flags) {
  const page = parseIntegerFlag(flags, 'page', 1, 10000) || 1;
  const size = parseIntegerFlag(flags, 'size', 1, 100) || 20;
  const data = await createMailClient().list({
    folder: flags.folder,
    unread: !!flags.unread,
    search: flags.search,
    page: page,
    size: size,
    all: !!flags.all
  });
  if (flags && flags.json) return Out.printJson(data);

  Out.printTitle('校内邮箱 · ' + data.folder.name + (data.unreadOnly ? ' · 未读' : ''));
  Out.printTable(
    ['ID', '时间', '发件人', '状态', '主题'],
    data.items.map(function (item) {
      const state = (item.read ? '已读' : '未读') + (item.hasAttachment ? ' · 附件' : '');
      return [
        item.id || '-',
        item.receivedAt || item.sentAt || '-',
        item.from || '-',
        state,
        item.subject || '（无主题）'
      ];
    }),
    { aligns: ['left', 'left', 'left', 'left', 'left'] }
  );
  Out.printKeyValues(pageSummary(data));
}

async function mailShow(flags, positionals) {
  const id = requireId(positionals, flags, '请提供邮件 ID，例如 cuc mail show AL6AQgAdKoTxe8hghmp-I4qp');
  const data = await createMailClient().show(id);
  if (flags && flags.json) return Out.printJson(data);

  Out.printTitle(data.subject || ('邮件 ' + id));
  const pairs = [
    ['发件人', data.from.length ? data.from.join('，') : '-'],
    ['收件人', data.to.length ? data.to.join('，') : '-']
  ];
  if (data.cc.length) pairs.push(['抄送', data.cc.join('，')]);
  pairs.push(['时间', data.sentAt || data.receivedAt || '-']);
  pairs.push(['附件', data.attachments.length ? data.attachments.length + ' 个' : '-']);
  pairs.push(['邮件ID', data.id || id]);
  Out.printKeyValues(pairs);

  if (data.content) {
    Out.printSection('正文');
    process.stdout.write(data.content + '\n');
  }
  if (data.attachments.length) {
    Out.printSection('附件');
    Out.printTable(
      ['ID', '文件名', '类型', '大小', '内嵌'],
      data.attachments.map(function (item) {
        return [
          item.id || '-',
          item.name || '-',
          item.contentType || '-',
          formatBytes(item.size),
          item.inline ? '是' : '否'
        ];
      }),
      { aligns: ['right', 'left', 'left', 'right', 'left'] }
    );
  }
}

const MAIL_ACTIONS = {
  auth: function (flags) { return mailAuth(flags); },
  login: function (flags) { return mailAuth(flags); },
  logout: function (flags) { return mailLogout(flags); },
  status: function (flags) { return mailStatus(flags); },
  unread: function (flags) { return mailUnread(flags); },
  folders: function (flags) { return mailFolders(flags); },
  list: function (flags) { return mailList(flags); },
  inbox: function (flags) { return mailList(flags); },
  show: function (flags, positionals) { return mailShow(flags, positionals); },
  read: function (flags, positionals) { return mailShow(flags, positionals); }
};

async function handleMail(positionals, flags) {
  const action = pickSubcommand(positionals, MAIL_ACTIONS, mailHelpText, '校内邮箱');
  if (!action) return null;
  return action(flags, positionals);
}

module.exports = {
  handleMail,
  MAIL_USAGE,
  wantsBrowserMailAuth
};
