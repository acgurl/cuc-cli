#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

SERVER_HOST="${CUC_SERVER_HOST:-127.0.0.1}"
SERVER_PORT="${CUC_SERVER_PORT:-8787}"
MCP_HOST="${CUC_MCP_HOST:-127.0.0.1}"
MCP_PORT="${CUC_MCP_PORT:-8788}"
MCP_ORIGINS="${CUC_MCP_ORIGINS:-}"

usage() {
  cat <<'EOF'
用法: bash scripts/termux-mcp.sh [选项]

在 Termux 中一键启动 cuc-server 与 cuc-mcp (--http)，并在就绪后输出包含密钥的完整 MCP JSON 配置。

选项:
  --host <地址>         MCP 监听地址 (默认: 127.0.0.1)
  --port <端口>         MCP 监听端口 (默认: 8788)
  --server-port <端口>  cuc-server 监听端口 (默认: 8787)
  --lan                 允许局域网访问 MCP (等价于 --host 0.0.0.0)
  --origins <来源>      设置 CUC_MCP_ORIGINS (逗号分隔，或 *)
  -h, --help            显示帮助

环境变量 (可选):
  CUC_SERVER_KEY        自定义 cuc-server 密钥 (默认自动随机生成)
  CUC_MCP_KEY           自定义 MCP 密钥 (默认自动随机生成)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      MCP_HOST="${2:-}"
      shift 2
      ;;
    --port)
      MCP_PORT="${2:-}"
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
      MCP_ORIGINS="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "未知参数: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! command -v node >/dev/null 2>&1; then
  echo "错误: 未找到 node。在 Termux 中请先执行: pkg install nodejs-lts" >&2
  exit 1
fi

NODE_OK="$(node -e 'const [maj, min] = process.versions.node.split(".").map(Number); console.log(maj > 22 || (maj === 22 && min >= 4) ? "1" : "0");')"
if [[ "$NODE_OK" != "1" ]]; then
  echo "错误: 需要 Node.js >= 22.4，当前版本: $(node -v)" >&2
  exit 1
fi

gen_key() {
  node -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))'
}

CUC_SERVER_KEY="${CUC_SERVER_KEY:-$(gen_key)}"
CUC_MCP_KEY="${CUC_MCP_KEY:-$(gen_key)}"
CUC_SERVER_URL="http://${SERVER_HOST}:${SERVER_PORT}"

LOG_DIR="${TMPDIR:-/tmp}/cuc-mcp-$$"
mkdir -p "$LOG_DIR"
SERVER_LOG="${LOG_DIR}/cuc-server.log"
MCP_LOG="${LOG_DIR}/cuc-mcp.log"

SERVER_PID=""
MCP_PID=""
TAIL_PID=""

cleanup() {
  local code=$?
  trap - INT TERM EXIT
  if [[ -n "$TAIL_PID" ]] && kill -0 "$TAIL_PID" 2>/dev/null; then
    kill "$TAIL_PID" 2>/dev/null || true
    wait "$TAIL_PID" 2>/dev/null || true
  fi
  if [[ -n "$MCP_PID" ]] && kill -0 "$MCP_PID" 2>/dev/null; then
    kill "$MCP_PID" 2>/dev/null || true
    wait "$MCP_PID" 2>/dev/null || true
  fi
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$LOG_DIR"
  exit "$code"
}
trap cleanup INT TERM EXIT

echo "[1/3] 正在启动 cuc-server (${SERVER_HOST}:${SERVER_PORT})..."
CUC_SERVER_HOST="$SERVER_HOST" \
CUC_SERVER_PORT="$SERVER_PORT" \
CUC_SERVER_KEY="$CUC_SERVER_KEY" \
  node "${ROOT_DIR}/bin/cuc-server.js" >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!

# 等待 cuc-server 监听端口就绪
if ! node -e '
const net = require("node:net");
const host = process.argv[1];
const port = Number(process.argv[2]);
const pid = Number(process.argv[3]);
const deadline = Date.now() + 8000;
function check() {
  try { process.kill(pid, 0); } catch { process.exit(2); }
  const sock = net.connect({ host, port });
  sock.once("connect", () => { sock.destroy(); process.exit(0); });
  sock.once("error", () => {
    sock.destroy();
    if (Date.now() > deadline) process.exit(1);
    setTimeout(check, 150);
  });
}
check();
' "$SERVER_HOST" "$SERVER_PORT" "$SERVER_PID"; then
  echo "cuc-server 启动失败，日志如下:" >&2
  cat "$SERVER_LOG" >&2 || true
  exit 1
fi

echo "[2/3] 正在启动 cuc-mcp (${MCP_HOST}:${MCP_PORT})..."
CUC_SERVER_URL="$CUC_SERVER_URL" \
CUC_SERVER_KEY="$CUC_SERVER_KEY" \
CUC_MCP_KEY="$CUC_MCP_KEY" \
CUC_MCP_ORIGINS="$MCP_ORIGINS" \
  node "${ROOT_DIR}/mcp/bin/cuc-mcp.js" --http --host "$MCP_HOST" --port "$MCP_PORT" >"$MCP_LOG" 2>&1 &
MCP_PID=$!

PROBE_HOST="$MCP_HOST"
if [[ "$PROBE_HOST" == "0.0.0.0" || "$PROBE_HOST" == "::" ]]; then
  PROBE_HOST="127.0.0.1"
fi

# 等待 cuc-mcp /health 就绪
if ! node -e '
const host = process.argv[1];
const port = Number(process.argv[2]);
const pid = Number(process.argv[3]);
const deadline = Date.now() + 8000;
async function check() {
  try { process.kill(pid, 0); } catch { process.exit(2); }
  try {
    const res = await fetch(`http://${host}:${port}/health`);
    if (res.ok) process.exit(0);
  } catch {}
  if (Date.now() > deadline) process.exit(1);
  setTimeout(check, 150);
}
check();
' "$PROBE_HOST" "$MCP_PORT" "$MCP_PID"; then
  echo "cuc-mcp 启动失败，日志如下:" >&2
  cat "$MCP_LOG" >&2 || true
  exit 1
fi

echo "[3/3] 正在验证 MCP 鉴权与初始化接口..."
VERIFY_MSG="$(node -e '
const host = process.argv[1];
const port = Number(process.argv[2]);
const key = process.argv[3];
(async () => {
  const res = await fetch(`http://${host}:${port}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
      "X-API-Key": key
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "termux-check", version: "1.0.0" }
      }
    })
  });
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${await res.text()}`);
    process.exit(1);
  }
  const text = await res.text();
  const sid = res.headers.get("mcp-session-id") || "-";
  console.log(`验证通过 (HTTP ${res.status}, session=${sid})`);
})().catch((err) => {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
});
' "$PROBE_HOST" "$MCP_PORT" "$CUC_MCP_KEY")" || {
  echo "MCP 自检失败，日志如下:" >&2
  cat "$SERVER_LOG" "$MCP_LOG" >&2 || true
  exit 1
}
echo "$VERIFY_MSG"

DISPLAY_HOST="$PROBE_HOST"
if [[ "$MCP_HOST" == "0.0.0.0" ]]; then
  LAN_IP="$(node -e '
const os = require("node:os");
const nets = os.networkInterfaces();
for (const list of Object.values(nets)) {
  for (const item of list || []) {
    if (item.family === "IPv4" && !item.internal) {
      console.log(item.address);
      process.exit(0);
    }
  }
}
' 2>/dev/null || true)"
  if [[ -n "$LAN_IP" ]]; then
    DISPLAY_HOST="$LAN_IP"
  fi
fi

echo "=================================================="
echo "cuc-server 与 cuc-mcp 已在 Termux 启动成功"
echo "cuc-server : http://${SERVER_HOST}:${SERVER_PORT}"
echo "cuc-mcp    : http://${MCP_HOST}:${MCP_PORT}"
echo "CUC_MCP_KEY: ${CUC_MCP_KEY}"
echo "=================================================="
echo ""
echo "1) Streamable HTTP 客户端配置 (推荐):"
cat <<EOF
{
  "mcpServers": {
    "cuc": {
      "type": "http",
      "url": "http://${DISPLAY_HOST}:${MCP_PORT}/mcp",
      "headers": {
        "X-API-Key": "${CUC_MCP_KEY}"
      }
    }
  }
}
EOF
echo ""
echo "2) 旧版 SSE 客户端配置:"
cat <<EOF
{
  "mcpServers": {
    "cuc": {
      "url": "http://${DISPLAY_HOST}:${MCP_PORT}/sse?key=${CUC_MCP_KEY}"
    }
  }
}
EOF
echo ""
echo "按 Ctrl+C 停止服务，以下为实时运行日志:"
echo "--------------------------------------------------"

tail -n +1 -f "$SERVER_LOG" "$MCP_LOG" &
TAIL_PID=$!

# 任一子进程退出则清理并退出
while kill -0 "$SERVER_PID" 2>/dev/null && kill -0 "$MCP_PID" 2>/dev/null; do
  sleep 1
done

echo "服务已意外退出，日志如下:" >&2
cat "$SERVER_LOG" "$MCP_LOG" >&2 || true
exit 1
