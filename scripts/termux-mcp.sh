#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

ACTION="start"
SERVER_HOST="${CUC_SERVER_HOST:-127.0.0.1}"
SERVER_PORT="${CUC_SERVER_PORT:-8787}"
MCP_HOST="${CUC_MCP_HOST:-127.0.0.1}"
MCP_PORT="${CUC_MCP_PORT:-8788}"
MCP_ORIGINS="*"
ORIGINS_SET="0"
BACKGROUND="0"
TAIL_LINES="50"
SERVER_KEY_ARG="${CUC_SERVER_KEY:-}"
MCP_KEY_ARG="${CUC_MCP_KEY:-}"

STATE_DIR="${CUC_MCP_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/cuc-mcp}"
STATE_FILE="${STATE_DIR}/state.json"
DAEMON_LOG_DIR="${STATE_DIR}/logs"

usage() {
  cat <<'EOF'
用法: bash scripts/termux-mcp.sh [命令] [选项]

在 Termux 中一键启动 cuc-server 与 cuc-mcp (--http)，默认允许所有跨域请求 (*)，
输出完整 MCP 配置，支持实时日志监控与后台运行。

命令 (默认: start):
  start                 启动 cuc-server 与 cuc-mcp (默认前台运行并实时监控日志)
  stop                  停止后台运行的服务
  restart               重启后台服务
  status                查看后台服务运行状态与健康检查
  logs                  实时监控后台服务日志
  config                重新输出当前后台服务的完整 MCP 配置
  help                  显示本帮助信息

选项:
  -d, --background      后台运行模式 (等价于 --daemon；启动后输出配置并退出当前终端)
  --host <地址>         MCP 监听地址 (默认: 127.0.0.1)
  --port <端口>         MCP 监听端口 (默认: 8788)
  --server-host <地址>  cuc-server 监听地址 (默认: 127.0.0.1)
  --server-port <端口>  cuc-server 监听端口 (默认: 8787)
  --lan                 允许局域网访问 MCP (等价于 --host 0.0.0.0)
  --origins <来源>      设置 CUC_MCP_ORIGINS (默认: *，允许所有跨域请求；逗号分隔，传 "" 禁用跨域)
  --server-key <密钥>   自定义 cuc-server 密钥 (默认自动随机生成)
  --mcp-key <密钥>      自定义 MCP 密钥 (默认自动随机生成)
  --tail <行数>         logs 模式下初始显示的历史日志行数 (默认: 50)
  -h, --help            显示帮助

环境变量 (可选):
  CUC_SERVER_KEY        自定义 cuc-server 密钥 (默认自动随机生成)
  CUC_MCP_KEY           自定义 MCP 密钥 (默认自动随机生成)
  CUC_MCP_STATE_DIR     自定义状态与日志目录 (默认: ~/.local/state/cuc-mcp)

示例:
  # 前台启动 (允许所有跨域，输出完整配置并实时监控日志，Ctrl+C 退出)
  bash scripts/termux-mcp.sh

  # 后台启动 (允许所有跨域 + 局域网访问)
  bash scripts/termux-mcp.sh -d --lan

  # 后台运行后随时查看日志、状态、配置或停止
  bash scripts/termux-mcp.sh logs
  bash scripts/termux-mcp.sh status
  bash scripts/termux-mcp.sh config
  bash scripts/termux-mcp.sh stop
EOF
}

if [[ $# -gt 0 ]]; then
  case "$1" in
    start|stop|restart|status|logs|config|help)
      ACTION="$1"
      shift
      ;;
  esac
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    -d|--background|--daemon)
      BACKGROUND="1"
      shift
      ;;
    --host)
      MCP_HOST="${2:-}"
      shift 2
      ;;
    --port)
      MCP_PORT="${2:-}"
      shift 2
      ;;
    --server-host)
      SERVER_HOST="${2:-}"
      shift 2
      ;;
    --server-port)
      SERVER_PORT="${2:-}"
      shift 2
      ;;
    --lan)
      MCP_HOST="0.0.0.0"
      shift
      ;;
    --origins)
      if [[ $# -lt 2 ]]; then
        echo "错误: --origins 缺少值" >&2
        exit 1
      fi
      MCP_ORIGINS="$2"
      ORIGINS_SET="1"
      shift 2
      ;;
    --server-key)
      SERVER_KEY_ARG="${2:-}"
      shift 2
      ;;
    --mcp-key)
      MCP_KEY_ARG="${2:-}"
      shift 2
      ;;
    --tail)
      TAIL_LINES="${2:-50}"
      shift 2
      ;;
    -h|--help)
      ACTION="help"
      shift
      ;;
    *)
      echo "未知参数: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

ensure_node() {
  if ! command -v node >/dev/null 2>&1; then
    echo "错误: 未找到 node。在 Termux 中请先执行: pkg install nodejs-lts" >&2
    exit 1
  fi
  local node_ok
  node_ok="$(node -e 'const [maj, min] = process.versions.node.split(".").map(Number); console.log(maj > 22 || (maj === 22 && min >= 4) ? "1" : "0");')"
  if [[ "$node_ok" != "1" ]]; then
    echo "错误: 需要 Node.js >= 22.4，当前版本: $(node -v)" >&2
    exit 1
  fi
}

gen_key() {
  node -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))'
}

probe_host_of() {
  local h="$1"
  if [[ "$h" == "0.0.0.0" || "$h" == "::" ]]; then
    echo "127.0.0.1"
  else
    echo "$h"
  fi
}

display_host_of() {
  local h="$1"
  local probe
  probe="$(probe_host_of "$h")"
  if [[ "$h" != "0.0.0.0" ]]; then
    echo "$probe"
    return
  fi
  local lan_ip
  lan_ip="$(node -e '
const os = require("node:os");
const nets = os.networkInterfaces();
for (const list of Object.values(nets)) {
  for (const item of list || []) {
    if (item.family === "IPv4" && !item.internal && !item.address.startsWith("169.254.")) {
      console.log(item.address);
      process.exit(0);
    }
  }
}
' 2>/dev/null || true)"
  if [[ -n "$lan_ip" ]]; then
    echo "$lan_ip"
  else
    echo "$probe"
  fi
}

is_pid_alive() {
  local pid="${1:-}"
  [[ -n "$pid" && "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null
}

stop_pid_safe() {
  local pid="${1:-}"
  if ! is_pid_alive "$pid"; then
    return 0
  fi
  kill "$pid" 2>/dev/null || true
  local i=0
  while is_pid_alive "$pid" && [[ $i -lt 20 ]]; do
    sleep 0.15
    i=$((i + 1))
  done
  if is_pid_alive "$pid"; then
    kill -9 "$pid" 2>/dev/null || true
  fi
}

read_state_field() {
  local field="$1"
  node -e '
const fs = require("node:fs");
const file = process.argv[1];
const key = process.argv[2];
if (!fs.existsSync(file)) process.exit(1);
const data = JSON.parse(fs.readFileSync(file, "utf8"));
let cur = data;
for (const part of key.split(".")) {
  if (cur == null || !(part in cur)) process.exit(1);
  cur = cur[part];
}
process.stdout.write(String(cur ?? ""));
' "$STATE_FILE" "$field" 2>/dev/null
}

save_state() {
  mkdir -p "$STATE_DIR"
  node -e '
const fs = require("node:fs");
const [file, serverPid, mcpPid, serverHost, serverPort, mcpHost, mcpPort, displayHost, origins, mcpKey, logDir, serverLog, mcpLog] = process.argv.slice(1);
const data = {
  serverPid: Number(serverPid),
  mcpPid: Number(mcpPid),
  serverHost,
  serverPort: Number(serverPort),
  mcpHost,
  mcpPort: Number(mcpPort),
  displayHost,
  origins,
  mcpKey,
  startedAt: new Date().toISOString(),
  logDir,
  logFiles: { serverLog, mcpLog }
};
fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
' "$STATE_FILE" "$@"
}

print_full_config() {
  local srv_host="$1"
  local srv_port="$2"
  local listen_host="$3"
  local listen_port="$4"
  local disp_host="$5"
  local api_key="$6"
  local cors_origins="$7"
  local srv_pid="$8"
  local mcp_pid="$9"
  local mode_label="${10}"
  local log_dir="${11}"

  local cors_display
  if [[ "$cors_origins" == "*" ]]; then
    cors_display="* (允许所有跨域请求)"
  elif [[ -z "$cors_origins" ]]; then
    cors_display="(未启用跨域)"
  else
    cors_display="$cors_origins"
  fi

  echo ""
  echo "=================================================="
  echo "cuc-server 与 cuc-mcp 已启动 (${mode_label})"
  echo "cuc-server     : http://${srv_host}:${srv_port} (PID: ${srv_pid})"
  echo "cuc-mcp        : http://${listen_host}:${listen_port} (PID: ${mcp_pid})"
  echo "CORS (Origins) : ${cors_display}"
  echo "CUC_MCP_KEY    : ${api_key}"
  echo "日志目录       : ${log_dir}"
  echo "=================================================="
  echo ""
  echo "1) Streamable HTTP 客户端配置 (推荐，完整 mcpServers JSON):"
  cat <<EOF
{
  "mcpServers": {
    "cuc": {
      "type": "http",
      "url": "http://${disp_host}:${listen_port}/mcp",
      "headers": {
        "X-API-Key": "${api_key}"
      }
    }
  }
}
EOF
  echo ""
  echo "2) 旧版 SSE 客户端配置 (完整 mcpServers JSON):"
  cat <<EOF
{
  "mcpServers": {
    "cuc": {
      "url": "http://${disp_host}:${listen_port}/sse?key=${api_key}"
    }
  }
}
EOF
  echo ""
  echo "3) Claude Code CLI 添加命令:"
  echo "claude mcp add --transport http cuc http://${disp_host}:${listen_port}/mcp --header \"X-API-Key: ${api_key}\""
  echo ""
}

watch_logs() {
  local server_log="$1"
  local mcp_log="$2"
  local server_pid="$3"
  local mcp_pid="$4"
  local initial_tail="$5"
  local fail_on_exit="$6"

  node -e '
const fs = require("node:fs");
const [serverLog, mcpLog, serverPidStr, mcpPidStr, tailStr, failOnExitStr] = process.argv.slice(1);
const watchPids = [Number(serverPidStr), Number(mcpPidStr)].filter((n) => Number.isFinite(n) && n > 0);
const initialTail = Number(tailStr);
const failOnExit = failOnExitStr === "1";

const isWin = process.platform === "win32";
const isAlive = (pid) => {
  if (isWin) return true;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

const writeTagged = (tag, line) => {
  const prefix = `[${tag}] `;
  if (line.startsWith(prefix)) {
    process.stdout.write(line + "\n");
  } else {
    process.stdout.write(prefix + line + "\n");
  }
};

const sources = [
  { tag: "cuc-server", path: serverLog, pos: 0, buf: "" },
  { tag: "cuc-mcp", path: mcpLog, pos: 0, buf: "" }
];

if (initialTail >= 0) {
  for (const s of sources) {
    if (!fs.existsSync(s.path)) continue;
    const text = fs.readFileSync(s.path, "utf8");
    s.pos = Buffer.byteLength(text, "utf8");
    if (initialTail > 0 && text.length > 0) {
      const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
      for (const line of lines.slice(-initialTail)) {
        if (line !== "") writeTagged(s.tag, line);
      }
    }
  }
}

const poll = () => {
  for (const s of sources) {
    if (!fs.existsSync(s.path)) continue;
    let stat;
    try { stat = fs.statSync(s.path); } catch { continue; }
    if (stat.size < s.pos) { s.pos = 0; s.buf = ""; }
    if (stat.size > s.pos) {
      const len = stat.size - s.pos;
      const fd = fs.openSync(s.path, "r");
      try {
        const buffer = Buffer.alloc(len);
        const bytesRead = fs.readSync(fd, buffer, 0, len, s.pos);
        s.pos += bytesRead;
        const combined = s.buf + buffer.subarray(0, bytesRead).toString("utf8");
        const parts = combined.split(/\r?\n/);
        for (let i = 0; i < parts.length - 1; i++) {
          writeTagged(s.tag, parts[i]);
        }
        s.buf = parts[parts.length - 1];
      } finally {
        fs.closeSync(fd);
      }
    }
  }

  if (watchPids.length > 0) {
    const dead = watchPids.filter((p) => !isAlive(p));
    if (failOnExit && dead.length > 0) {
      for (const s of sources) {
        if (s.buf) { writeTagged(s.tag, s.buf); s.buf = ""; }
      }
      process.exit(1);
    }
    if (!failOnExit && dead.length === watchPids.length) {
      console.log("后台服务进程已全部退出，停止日志监控。");
      process.exit(0);
    }
  }
};

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
poll();
setInterval(poll, 150);
' "$server_log" "$mcp_log" "$server_pid" "$mcp_pid" "$initial_tail" "$fail_on_exit"
}

cmd_stop() {
  local quiet="${1:-0}"
  if [[ ! -f "$STATE_FILE" ]]; then
    if [[ "$quiet" != "1" ]]; then
      echo "未检测到正在运行的后台 MCP 服务。"
    fi
    return 0
  fi

  local srv_pid mcp_pid stopped="0"
  srv_pid="$(read_state_field serverPid || true)"
  mcp_pid="$(read_state_field mcpPid || true)"

  if is_pid_alive "$mcp_pid"; then
    echo "正在停止 cuc-mcp (PID: ${mcp_pid})..."
    stop_pid_safe "$mcp_pid"
    stopped="1"
  fi
  if is_pid_alive "$srv_pid"; then
    echo "正在停止 cuc-server (PID: ${srv_pid})..."
    stop_pid_safe "$srv_pid"
    stopped="1"
  fi

  rm -f "$STATE_FILE"
  if [[ "$stopped" == "1" ]]; then
    echo "后台服务已停止。"
  elif [[ "$quiet" != "1" ]]; then
    echo "后台服务进程已不存在，已清理残留状态文件。"
  fi
}

cmd_status() {
  if [[ ! -f "$STATE_FILE" ]]; then
    echo "状态: 未运行 (无后台实例记录)"
    return 0
  fi

  local srv_pid mcp_pid srv_host srv_port mcp_host mcp_port origins started_at log_dir
  srv_pid="$(read_state_field serverPid || true)"
  mcp_pid="$(read_state_field mcpPid || true)"
  srv_host="$(read_state_field serverHost || true)"
  srv_port="$(read_state_field serverPort || true)"
  mcp_host="$(read_state_field mcpHost || true)"
  mcp_port="$(read_state_field mcpPort || true)"
  origins="$(read_state_field origins || true)"
  started_at="$(read_state_field startedAt || true)"
  log_dir="$(read_state_field logDir || true)"

  local srv_state="已退出" mcp_state="已退出" health_text="不可达"
  if is_pid_alive "$srv_pid"; then srv_state="运行中"; fi
  if is_pid_alive "$mcp_pid"; then
    mcp_state="运行中"
    local probe
    probe="$(probe_host_of "$mcp_host")"
    health_text="$(node -e '
const [host, port] = process.argv.slice(1);
fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(2000) })
  .then(async (r) => console.log(r.ok ? `正常 (${await r.text()})` : `异常 (HTTP ${r.status})`))
  .catch(() => console.log("异常 (健康检查失败)"));
' "$probe" "$mcp_port")"
  fi

  echo "=================================================="
  echo "cuc-server     : http://${srv_host}:${srv_port} [${srv_state}, PID: ${srv_pid}]"
  echo "cuc-mcp        : http://${mcp_host}:${mcp_port} [${mcp_state}, PID: ${mcp_pid}]"
  echo "健康检查       : ${health_text}"
  echo "CORS (Origins) : ${origins:-(未启用)}"
  echo "启动时间       : ${started_at}"
  echo "日志目录       : ${log_dir}"
  echo "=================================================="
}

cmd_config() {
  if [[ ! -f "$STATE_FILE" ]]; then
    echo "错误: 未检测到后台运行中的服务。请先使用 -d / --background 启动服务。" >&2
    exit 1
  fi

  local srv_pid mcp_pid srv_host srv_port mcp_host mcp_port disp_host origins api_key log_dir
  srv_pid="$(read_state_field serverPid || true)"
  mcp_pid="$(read_state_field mcpPid || true)"
  srv_host="$(read_state_field serverHost || true)"
  srv_port="$(read_state_field serverPort || true)"
  mcp_host="$(read_state_field mcpHost || true)"
  mcp_port="$(read_state_field mcpPort || true)"
  disp_host="$(read_state_field displayHost || true)"
  origins="$(read_state_field origins || true)"
  api_key="$(read_state_field mcpKey || true)"
  log_dir="$(read_state_field logDir || true)"

  if ! is_pid_alive "$srv_pid" || ! is_pid_alive "$mcp_pid"; then
    echo "警告: 后台服务进程已不完整或已退出，以下为上次记录的配置:" >&2
  fi

  print_full_config "$srv_host" "$srv_port" "$mcp_host" "$mcp_port" "$disp_host" "$api_key" "$origins" "$srv_pid" "$mcp_pid" "后台运行" "$log_dir"
}

cmd_logs() {
  if [[ ! -f "$STATE_FILE" ]]; then
    echo "错误: 未检测到后台服务记录。请先使用 -d / --background 启动服务，或在前台直接运行脚本查看实时日志。" >&2
    exit 1
  fi

  local srv_pid mcp_pid srv_log mcp_log log_dir
  srv_pid="$(read_state_field serverPid || true)"
  mcp_pid="$(read_state_field mcpPid || true)"
  srv_log="$(read_state_field logFiles.serverLog || true)"
  mcp_log="$(read_state_field logFiles.mcpLog || true)"
  log_dir="$(read_state_field logDir || true)"

  echo "正在实时监控后台日志 (目录: ${log_dir})，按 Ctrl+C 退出监控 (不会停止后台服务)..."
  echo "--------------------------------------------------"
  watch_logs "$srv_log" "$mcp_log" "$srv_pid" "$mcp_pid" "$TAIL_LINES" "0"
}

cmd_start() {
  if [[ "$BACKGROUND" == "1" && -f "$STATE_FILE" ]]; then
    local old_srv old_mcp
    old_srv="$(read_state_field serverPid || true)"
    old_mcp="$(read_state_field mcpPid || true)"
    if is_pid_alive "$old_srv" || is_pid_alive "$old_mcp"; then
      echo "错误: 检测到已有后台服务在运行 (server PID: ${old_srv}, mcp PID: ${old_mcp})。请先执行 stop、restart，或使用 config/logs 查看。" >&2
      exit 1
    fi
    rm -f "$STATE_FILE"
  fi

  local effective_server_key effective_mcp_key server_url probe_host server_probe_host display_host
  effective_server_key="${SERVER_KEY_ARG:-$(gen_key)}"
  effective_mcp_key="${MCP_KEY_ARG:-$(gen_key)}"
  server_url="http://${SERVER_HOST}:${SERVER_PORT}"
  probe_host="$(probe_host_of "$MCP_HOST")"
  server_probe_host="$(probe_host_of "$SERVER_HOST")"
  display_host="$(display_host_of "$MCP_HOST")"

  local log_dir server_log mcp_log
  if [[ "$BACKGROUND" == "1" ]]; then
    log_dir="$DAEMON_LOG_DIR"
  else
    log_dir="${STATE_DIR}/fg-$$"
  fi
  mkdir -p "$log_dir"
  server_log="${log_dir}/cuc-server.log"
  mcp_log="${log_dir}/cuc-mcp.log"
  : >"$server_log"
  : >"$mcp_log"

  local server_pid="" mcp_pid="" started_ok="0"

  cleanup() {
    local code=$?
    trap - INT TERM EXIT
    if [[ "$BACKGROUND" != "1" || "$started_ok" != "1" ]]; then
      stop_pid_safe "$mcp_pid"
      stop_pid_safe "$server_pid"
      if [[ "$BACKGROUND" != "1" ]]; then
        rm -rf "$log_dir"
      fi
    fi
    exit "$code"
  }
  trap cleanup INT TERM EXIT

  echo "[1/3] 正在启动 cuc-server (${SERVER_HOST}:${SERVER_PORT})..."
  if [[ "$BACKGROUND" == "1" ]]; then
    CUC_SERVER_HOST="$SERVER_HOST" \
    CUC_SERVER_PORT="$SERVER_PORT" \
    CUC_SERVER_KEY="$effective_server_key" \
      nohup node "${ROOT_DIR}/bin/cuc-server.js" </dev/null >"$server_log" 2>&1 &
    server_pid=$!
    disown "$server_pid" 2>/dev/null || true
  else
    CUC_SERVER_HOST="$SERVER_HOST" \
    CUC_SERVER_PORT="$SERVER_PORT" \
    CUC_SERVER_KEY="$effective_server_key" \
      node "${ROOT_DIR}/bin/cuc-server.js" >"$server_log" 2>&1 &
    server_pid=$!
  fi

  if ! node -e '
const net = require("node:net");
const host = process.argv[1];
const port = Number(process.argv[2]);
const pid = Number(process.argv[3]);
const isWin = process.platform === "win32";
const deadline = Date.now() + 8000;
function check() {
  if (!isWin) {
    try { process.kill(pid, 0); } catch { process.exit(2); }
  }
  const sock = net.connect({ host, port });
  sock.once("connect", () => { sock.destroy(); process.exit(0); });
  sock.once("error", () => {
    sock.destroy();
    if (Date.now() > deadline) process.exit(1);
    setTimeout(check, 150);
  });
}
check();
' "$server_probe_host" "$SERVER_PORT" "$server_pid"; then
    echo "cuc-server 启动失败，日志如下:" >&2
    cat "$server_log" >&2 || true
    exit 1
  fi

  echo "[2/3] 正在启动 cuc-mcp (${MCP_HOST}:${MCP_PORT}, CORS Origins: ${MCP_ORIGINS:-(disabled)})..."
  if [[ "$BACKGROUND" == "1" ]]; then
    CUC_SERVER_URL="$server_url" \
    CUC_SERVER_KEY="$effective_server_key" \
    CUC_MCP_KEY="$effective_mcp_key" \
    CUC_MCP_ORIGINS="$MCP_ORIGINS" \
      nohup node "${ROOT_DIR}/mcp/bin/cuc-mcp.js" --http --host "$MCP_HOST" --port "$MCP_PORT" </dev/null >"$mcp_log" 2>&1 &
    mcp_pid=$!
    disown "$mcp_pid" 2>/dev/null || true
  else
    CUC_SERVER_URL="$server_url" \
    CUC_SERVER_KEY="$effective_server_key" \
    CUC_MCP_KEY="$effective_mcp_key" \
    CUC_MCP_ORIGINS="$MCP_ORIGINS" \
      node "${ROOT_DIR}/mcp/bin/cuc-mcp.js" --http --host "$MCP_HOST" --port "$MCP_PORT" >"$mcp_log" 2>&1 &
    mcp_pid=$!
  fi

  if ! node -e '
const host = process.argv[1];
const port = Number(process.argv[2]);
const pid = Number(process.argv[3]);
const isWin = process.platform === "win32";
const deadline = Date.now() + 8000;
async function check() {
  if (!isWin) {
    try { process.kill(pid, 0); } catch { process.exit(2); }
  }
  try {
    const res = await fetch(`http://${host}:${port}/health`);
    if (res.ok) process.exit(0);
  } catch {}
  if (Date.now() > deadline) process.exit(1);
  setTimeout(check, 150);
}
check();
' "$probe_host" "$MCP_PORT" "$mcp_pid"; then
    echo "cuc-mcp 启动失败，日志如下:" >&2
    cat "$mcp_log" >&2 || true
    exit 1
  fi

  echo "[3/3] 正在验证 MCP 鉴权、初始化接口与跨域配置..."
  local verify_msg
  verify_msg="$(node -e '
const [host, portStr, key, origins] = process.argv.slice(1);
const port = Number(portStr);
(async () => {
  const headers = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
    "X-API-Key": key
  };
  if (origins === "*") {
    headers["Origin"] = "http://localhost";
  }
  const res = await fetch(`http://${host}:${port}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "termux-mcp-check", version: "1.0.0" }
      }
    })
  });
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${await res.text()}`);
    process.exit(1);
  }
  await res.text();
  const sid = res.headers.get("mcp-session-id") || "";
  const acao = res.headers.get("access-control-allow-origin") || "";
  if (origins === "*" && acao !== "*") {
    console.error(`CORS 验证失败: 期望 Access-Control-Allow-Origin: *, 实际: ${acao || "(无)"}`);
    process.exit(1);
  }
  if (sid) {
    await fetch(`http://${host}:${port}/mcp`, {
      method: "DELETE",
      headers: { "X-API-Key": key, "Mcp-Session-Id": sid }
    }).catch(() => {});
  }
  const corsNote = origins === "*" ? ", CORS=*" : (origins ? `, CORS=${origins}` : ", CORS=disabled");
  console.log(`验证通过 (HTTP ${res.status}, session=${sid || "-"}${corsNote})`);
})().catch((err) => {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
});
' "$probe_host" "$MCP_PORT" "$effective_mcp_key" "$MCP_ORIGINS")" || {
    echo "MCP 自检失败，日志如下:" >&2
    cat "$server_log" "$mcp_log" >&2 || true
    exit 1
  }
  echo "$verify_msg"

  started_ok="1"
  local mode_label="前台模式"
  if [[ "$BACKGROUND" == "1" ]]; then
    mode_label="后台模式"
  fi

  print_full_config "$SERVER_HOST" "$SERVER_PORT" "$MCP_HOST" "$MCP_PORT" "$display_host" "$effective_mcp_key" "$MCP_ORIGINS" "$server_pid" "$mcp_pid" "$mode_label" "$log_dir"

  if [[ "$BACKGROUND" == "1" ]]; then
    save_state "$server_pid" "$mcp_pid" "$SERVER_HOST" "$SERVER_PORT" "$MCP_HOST" "$MCP_PORT" "$display_host" "$MCP_ORIGINS" "$effective_mcp_key" "$log_dir" "$server_log" "$mcp_log"
    echo "服务已在后台持续运行。常用管理命令:"
    echo "  查看实时日志 : bash scripts/termux-mcp.sh logs"
    echo "  查看运行状态 : bash scripts/termux-mcp.sh status"
    echo "  再次查看配置 : bash scripts/termux-mcp.sh config"
    echo "  停止后台服务 : bash scripts/termux-mcp.sh stop"
    trap - INT TERM EXIT
    return 0
  fi

  echo "按 Ctrl+C 停止服务，以下为实时运行日志:"
  echo "--------------------------------------------------"
  if ! watch_logs "$server_log" "$mcp_log" "$server_pid" "$mcp_pid" "-1" "1"; then
    echo "服务已意外退出，日志如下:" >&2
    cat "$server_log" "$mcp_log" >&2 || true
    exit 1
  fi
}

case "$ACTION" in
  help)
    usage
    ;;
  start)
    ensure_node
    cmd_start
    ;;
  stop)
    ensure_node
    cmd_stop "0"
    ;;
  restart)
    ensure_node
    cmd_stop "1"
    BACKGROUND="1"
    cmd_start
    ;;
  status)
    ensure_node
    cmd_status
    ;;
  logs)
    ensure_node
    cmd_logs
    ;;
  config)
    ensure_node
    cmd_config
    ;;
esac
