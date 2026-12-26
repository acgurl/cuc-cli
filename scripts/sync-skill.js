'use strict';

// 只替换每篇参考文档末尾的契约表；工作流和限制由人维护。
const fs = require('node:fs');
const path = require('node:path');
const { PARAMS, TOOLS } = require('../mcp/src/catalog');
const { buildRequest } = require('../mcp/src/tools');

const ROOT = path.join(__dirname, '..', 'skills', 'cuc-campus', 'references');
const MARKER = '<!-- generated: npm run skill:sync -->';
const GROUPS = {
  auth: ['cuc_status', 'cuc_auth', 'cuc_profile'],
  academic: ['cuc_timetable', 'cuc_jw', 'cuc_room', 'cuc_lab'],
  learning: ['cuc_lms'],
  card: ['cuc_card', 'cuc_qrcode'],
  activity: ['cuc_activity', 'cuc_visitor'],
  campus: ['cuc_portal', 'cuc_notice', 'cuc_message', 'cuc_mail'],
  library: ['cuc_library', 'cuc_library_book', 'cuc_library_seat', 'cuc_library_space'],
  network: ['cuc_net'],
  backends: ['cuc_request']
};

function parameter(key, ref) {
  const def = PARAMS[ref === true ? key : ref];
  const type = def.enum ? def.enum.join('/') : { boolean: 'bool', integer: 'int', string: 'str' }[def.type];
  const range = def.minimum === undefined ? '' : ` ${def.minimum}..${def.maximum ?? ''}`;
  const flag = def.flag && def.flag !== key ? ` → ${def.flag}` : '';
  return '`' + key + (ref === true ? '*' : '') + flag + ':' + type + range + '`';
}

function renderTool(tool) {
  const lines = ['### `' + tool.name + '`', ''];
  if (tool.raw) {
    lines.push('无 action。`path*` 为已知只读路径，`query` 为可选的 CLI 选项对象。禁止传入外部 URL、凭据或管理路径。');
    return lines.join('\n');
  }
  lines.push('| action | HTTP | 参数（* 必填） |', '| --- | --- | --- |');
  for (const [action, spec] of Object.entries(tool.actions || { '': {} })) {
    // 由实际映射器解析路由，尤其是认证和配置管理的非 GET 路径。
    const args = action ? { action } : {};
    for (const [key, ref] of Object.entries(spec)) {
      if (ref === true) args[key] = 'sample_' + key;
    }
    const request = buildRequest(tool.name, args);
    const route = request.path.replace(/sample_(\w+)/g, '{$1}');
    const params = Object.entries(spec).map(([key, ref]) => parameter(key, ref));
    lines.push(`| ${action || '—'} | \`${request.method || 'GET'} ${route}\` | ${params.join('，') || '—'} |`);
  }
  return lines.join('\n');
}

function syncSkill(write) {
  const pending = new Map(TOOLS.map(tool => [tool.name, tool]));
  const changes = new Map();
  for (const [group, names] of Object.entries(GROUPS)) {
    const file = path.join(ROOT, group + '.md');
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const parts = text.split(MARKER);
    if (parts.length !== 2) throw new Error('缺少或重复生成标记：' + file);
    const tables = names.map(name => {
      const tool = pending.get(name);
      if (!tool) throw new Error('工具重复或不存在：' + name);
      pending.delete(name);
      return renderTool(tool);
    });
    const expected = parts[0] + MARKER + '\n\n## 接口速查\n\n' + tables.join('\n\n') + '\n';
    if (text !== expected) changes.set(file, expected);
  }
  if (pending.size) throw new Error('未分组工具：' + [...pending.keys()].join(', '));
  if (write) {
    for (const [file, text] of changes) fs.writeFileSync(file, text);
  }
  return [...changes.keys()];
}

if (require.main === module) {
  const files = syncSkill(true);
  console.log(`已同步 ${files.length} 篇参考文档，覆盖 ${TOOLS.length} 个工具。`);
}

module.exports = { syncSkill };
