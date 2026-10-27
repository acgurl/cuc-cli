'use strict';

// CLI 解析与只读 HTTP 网关共用的选项元数据，避免新增布尔选项时两处漏改。
const BOOLEAN_FLAGS = new Set(['json', 'web', 'keep', 'no-color', 'help', 'version', 'password-stdin', 'all', 'show', 'courses', 'show-pii']);

// HTTP 网关仍需独立白名单：不因为 CLI 新增布尔选项而自动放开网络入口。
const HTTP_BOOLEAN_FLAGS = new Set(['all', 'courses']);
const HTTP_BLOCKED_FLAGS = new Set(['web', 'keep', 'user', 'password-stdin', 'help', 'version', 'no-color', 'show-pii']);

module.exports = { BOOLEAN_FLAGS, HTTP_BOOLEAN_FLAGS, HTTP_BLOCKED_FLAGS };
