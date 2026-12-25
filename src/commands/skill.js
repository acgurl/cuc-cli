'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Out = require('../output');
const { CODES, CUCError } = require('../errors');
const { pickSubcommand } = require('./helpers');

const NAME = 'cuc-campus';
const SOURCE = path.join(__dirname, '..', '..', 'skills', NAME);
const SKILL_USAGE = [
  '  cuc skill path                    查看内置校园 Skill 目录',
  '  cuc skill install [--dir DIR]     安装到指定 skills 目录（默认当前项目 .claude/skills，不覆盖）'
];

function skillPath() {
  return SOURCE;
}

function installSkill(flags) {
  const dir = flags.dir === undefined ? path.join('.claude', 'skills') : flags.dir;
  if (!dir.trim()) throw new CUCError(CODES.INVALID_PARAM, '--dir 不能为空');
  const root = path.resolve(dir);
  const target = path.join(root, NAME);
  if (fs.lstatSync(target, { throwIfNoEntry: false })) {
    throw new CUCError(CODES.INVALID_PARAM, '目标已存在，未覆盖：' + target);
  }

  // 只分发入口和引用文档，不递归复制工作目录、隐藏文件或链接。
  const refs = fs.readdirSync(path.join(SOURCE, 'references'), { withFileTypes: true })
    .filter(entry => entry.isFile() && /^[a-z0-9-]+\.md$/.test(entry.name));
  fs.mkdirSync(root, { recursive: true });
  const stage = fs.mkdtempSync(path.join(root, '.cuc-stage-'));
  try {
    fs.mkdirSync(path.join(stage, 'references'));
    const files = ['SKILL.md', ...refs.map(entry => path.join('references', entry.name))];
    for (const file of files) {
      fs.copyFileSync(path.join(SOURCE, file), path.join(stage, file));
    }
    fs.renameSync(stage, target);
  } catch (error) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  return target;
}

function handleSkill(positionals, flags) {
  const run = pickSubcommand(positionals, { path: skillPath, install: installSkill },
    () => SKILL_USAGE.join('\n') + '\n', 'Skill');
  if (!run) return;
  const allowed = ['json', 'no-color'];
  if (run === installSkill) allowed.push('dir');
  if (positionals.length !== 2 || Object.keys(flags).some(key => !allowed.includes(key))) {
    throw new CUCError(CODES.INVALID_PARAM, '参数错误，运行 cuc skill 查看用法');
  }
  const result = run(flags);
  if (flags.json) return Out.printJson({ name: NAME, path: result });
  process.stdout.write(result + '\n');
}

module.exports = { handleSkill, SKILL_USAGE };
