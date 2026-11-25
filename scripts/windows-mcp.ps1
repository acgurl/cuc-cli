<#
.SYNOPSIS
在 Windows 上一键启动 cuc-server 与 cuc-mcp (HTTP 模式)，默认允许所有跨域请求，输出完整 MCP 配置，支持实时日志监控与后台运行。
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'stop', 'restart', 'status', 'logs', 'config', 'help')]
    [string]$Action = 'start',

    [Alias('Bind')]
    [string]$McpHost = $(if ($env:CUC_MCP_HOST) { $env:CUC_MCP_HOST } else { '127.0.0.1' }),

    [int]$Port = $(if ($env:CUC_MCP_PORT) { [int]$env:CUC_MCP_PORT } else { 8788 }),

    [string]$ServerHost = $(if ($env:CUC_SERVER_HOST) { $env:CUC_SERVER_HOST } else { '127.0.0.1' }),

    [int]$ServerPort = $(if ($env:CUC_SERVER_PORT) { [int]$env:CUC_SERVER_PORT } else { 8787 }),

    [Alias('d', 'Daemon')]
    [switch]$Background,

    [switch]$Lan,

    [string]$Origins = '',

    [string]$ServerKey = $env:CUC_SERVER_KEY,

    [string]$McpKey = $env:CUC_MCP_KEY,

    [int]$Tail = 50,

    [Alias('h')]
    [switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

try {
    [Console]::InputEncoding = [System.Text.Encoding]::UTF8
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
    # 非交互式管道环境下忽略控制台编码设置失败
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $ScriptDir '..')).Path

$StateRoot = if ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA 'cuc-mcp'
} else {
    Join-Path $env:TEMP 'cuc-mcp'
}
$StateFile = Join-Path $StateRoot 'state.json'
$DaemonLogDir = Join-Path $StateRoot 'logs'

if ($Help) {
    $Action = 'help'
}

if ($Lan) {
    $McpHost = '0.0.0.0'
}

# 默认允许所有跨域请求 (*)，仅在显式传入 -Origins 时覆盖
if (-not $PSBoundParameters.ContainsKey('Origins')) {
    $Origins = '*'
}

function Show-Usage {
    @'
用法:
  powershell -ExecutionPolicy Bypass -File scripts\windows-mcp.ps1 [命令] [选项]
  或直接使用包装脚本:
  scripts\windows-mcp.cmd [命令] [选项]

命令 (默认: start):
  start                 启动 cuc-server 与 cuc-mcp (默认前台运行并实时监控日志)
  stop                  停止后台运行的服务
  restart               重启后台服务
  status                查看后台服务运行状态与健康检查
  logs                  实时监控后台服务日志
  config                重新输出当前后台服务的完整 MCP 配置
  help                  显示本帮助信息

选项:
  -Background, -d       后台运行模式 (启动后输出配置并退出当前终端)
  -McpHost <地址>       MCP 监听地址 (默认: 127.0.0.1)
  -Port <端口>          MCP 监听端口 (默认: 8788)
  -ServerHost <地址>    cuc-server 监听地址 (默认: 127.0.0.1)
  -ServerPort <端口>    cuc-server 监听端口 (默认: 8787)
  -Lan                  允许局域网访问 MCP (等价于 -McpHost 0.0.0.0)
  -Origins <来源>       设置 CUC_MCP_ORIGINS (默认: *，允许所有跨域请求；逗号分隔多个来源，传 "" 禁用跨域)
  -ServerKey <密钥>     自定义 cuc-server 密钥 (默认自动随机生成)
  -McpKey <密钥>        自定义 MCP 密钥 (默认自动随机生成)
  -Tail <行数>          logs 模式下初始显示的历史日志行数 (默认: 50)
  -Help, -h             显示帮助

示例:
  # 前台启动 (允许所有跨域，输出完整配置并实时监控日志，Ctrl+C 退出)
  scripts\windows-mcp.cmd

  # 后台启动 (允许所有跨域 + 局域网访问)
  scripts\windows-mcp.cmd -Background -Lan

  # 后台运行后随时查看日志、状态、配置或停止
  scripts\windows-mcp.cmd logs
  scripts\windows-mcp.cmd status
  scripts\windows-mcp.cmd config
  scripts\windows-mcp.cmd stop
'@
}

function Ensure-Node {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        throw '未找到 node。请先安装 Node.js >= 22.4 (https://nodejs.org/)。'
    }
    $ver = ((& $nodeCmd.Source -v) -join '').Trim()
    if ($LASTEXITCODE -ne 0 -or $ver -notmatch '^v?(\d+)\.(\d+)') {
        throw "无法识别 Node.js 版本: $ver"
    }
    $maj = [int]$Matches[1]
    $min = [int]$Matches[2]
    if (-not ($maj -gt 22 -or ($maj -eq 22 -and $min -ge 4))) {
        throw "需要 Node.js >= 22.4，当前版本: $ver"
    }
    return $nodeCmd.Source
}

function New-RandomKey {
    $bytes = New-Object byte[] 24
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Test-ProcessAlive {
    param([int]$ProcessId)
    if ($ProcessId -le 0) { return $false }
    try {
        $p = Get-Process -Id $ProcessId -ErrorAction Stop
        return (-not $p.HasExited)
    } catch {
        return $false
    }
}

function Stop-ProcessSafe {
    param([int]$ProcessId, [string]$Label = 'process')
    if ($ProcessId -le 0) { return }
    try {
        $p = Get-Process -Id $ProcessId -ErrorAction Stop
        if (-not $p.HasExited) {
            Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
            try { $p.WaitForExit(3000) | Out-Null } catch {}
        }
    } catch {
        # 进程已不存在
    }
}

function Get-ProbeHost {
    param([string]$ListenHost)
    if ($ListenHost -eq '0.0.0.0' -or $ListenHost -eq '::') {
        return '127.0.0.1'
    }
    return $ListenHost
}

function Get-DisplayHost {
    param([string]$ListenHost)
    $probe = Get-ProbeHost $ListenHost
    if ($ListenHost -ne '0.0.0.0') {
        return $probe
    }
    try {
        $nics = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()
        foreach ($nic in $nics) {
            if ($nic.OperationalStatus -ne [System.Net.NetworkInformation.OperationalStatus]::Up) { continue }
            if ($nic.NetworkInterfaceType -eq [System.Net.NetworkInformation.NetworkInterfaceType]::Loopback) { continue }
            foreach ($uni in $nic.GetIPProperties().UnicastAddresses) {
                if ($uni.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
                    $ip = $uni.Address.IPAddressToString
                    if ($ip -and -not $ip.StartsWith('169.254.') -and $ip -ne '127.0.0.1') {
                        return $ip
                    }
                }
            }
        }
    } catch {}
    return $probe
}

function Read-State {
    if (-not (Test-Path $StateFile)) { return $null }
    try {
        return (Get-Content -Path $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Save-State {
    param([hashtable]$Data)
    if (-not (Test-Path $StateRoot)) {
        New-Item -ItemType Directory -Path $StateRoot -Force | Out-Null
    }
    $json = $Data | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText($StateFile, $json, [System.Text.UTF8Encoding]::new($false))
}

function Remove-StateFile {
    if (Test-Path $StateFile) {
        Remove-Item -Path $StateFile -Force -ErrorAction SilentlyContinue
    }
}

function Start-NodeWithEnv {
    param(
        [string]$NodeExe,
        [string[]]$ArgumentList,
        [hashtable]$EnvVars,
        [string]$StdoutPath,
        [string]$StderrPath
    )

    $saved = @{}
    try {
        foreach ($k in $EnvVars.Keys) {
            $saved[$k] = [System.Environment]::GetEnvironmentVariable($k, 'Process')
            [System.Environment]::SetEnvironmentVariable($k, $EnvVars[$k], 'Process')
        }

        $proc = Start-Process -FilePath $NodeExe `
            -ArgumentList $ArgumentList `
            -WorkingDirectory $RootDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $StdoutPath `
            -RedirectStandardError $StderrPath `
            -PassThru
        return $proc
    } finally {
        foreach ($k in $saved.Keys) {
            [System.Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process')
        }
    }
}

function Wait-TcpPort {
    param(
        [string]$TargetHost,
        [int]$TargetPort,
        [int]$ProcessId,
        [int]$TimeoutMs = 8000
    )
    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Test-ProcessAlive $ProcessId)) {
            return $false
        }
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            $iar = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(200, $false)) {
                $client.EndConnect($iar)
                return $true
            }
        } catch {
            # 继续等待
        } finally {
            $client.Dispose()
        }
        Start-Sleep -Milliseconds 150
    }
    return $false
}

function Wait-HealthEndpoint {
    param(
        [string]$TargetHost,
        [int]$TargetPort,
        [int]$ProcessId,
        [int]$TimeoutMs = 8000
    )
    $url = "http://${TargetHost}:${TargetPort}/health"
    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Test-ProcessAlive $ProcessId)) {
            return $false
        }
        try {
            $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 300) {
                return $true
            }
        } catch {
            # 继续等待
        }
        Start-Sleep -Milliseconds 150
    }
    return $false
}

function Test-McpEndpoint {
    param(
        [string]$TargetHost,
        [int]$TargetPort,
        [string]$ApiKey,
        [string]$ConfiguredOrigins
    )
    $uri = "http://${TargetHost}:${TargetPort}/mcp"
    $headers = @{
        'Accept'    = 'application/json, text/event-stream'
        'X-API-Key' = $ApiKey
    }
    if ($ConfiguredOrigins -eq '*') {
        $headers['Origin'] = 'http://localhost'
    }

    $body = (@{
        jsonrpc = '2.0'
        id      = 1
        method  = 'initialize'
        params  = @{
            protocolVersion = '2025-03-26'
            capabilities    = @{}
            clientInfo      = @{ name = 'windows-mcp-check'; version = '1.0.0' }
        }
    } | ConvertTo-Json -Depth 5 -Compress)

    $resp = Invoke-WebRequest -Uri $uri `
        -Method Post `
        -Headers $headers `
        -ContentType 'application/json; charset=utf-8' `
        -Body $body `
        -UseBasicParsing `
        -TimeoutSec 5 `
        -ErrorAction Stop

    if ($resp.StatusCode -lt 200 -or $resp.StatusCode -ge 300) {
        throw "HTTP $($resp.StatusCode): $($resp.Content)"
    }

    $sid = ''
    if ($resp.Headers['Mcp-Session-Id']) {
        $sid = ($resp.Headers['Mcp-Session-Id'] -join '').Trim()
    }
    $acao = ''
    if ($resp.Headers['Access-Control-Allow-Origin']) {
        $acao = ($resp.Headers['Access-Control-Allow-Origin'] -join '').Trim()
    }

    if ($ConfiguredOrigins -eq '*' -and $acao -ne '*') {
        throw "CORS 验证失败: 期望 Access-Control-Allow-Origin: *, 实际: $(if ($acao) { $acao } else { '(无)' })"
    }

    if ($sid) {
        try {
            Invoke-WebRequest -Uri $uri `
                -Method Delete `
                -Headers @{ 'X-API-Key' = $ApiKey; 'Mcp-Session-Id' = $sid } `
                -UseBasicParsing `
                -TimeoutSec 3 `
                -ErrorAction SilentlyContinue | Out-Null
        } catch {}
    }

    $corsNote = if ($ConfiguredOrigins -eq '*') {
        ', CORS=*'
    } elseif ($ConfiguredOrigins) {
        ", CORS=$ConfiguredOrigins"
    } else {
        ', CORS=disabled'
    }
    return "验证通过 (HTTP $($resp.StatusCode), session=$(if ($sid) { $sid } else { '-' })$corsNote)"
}

function Show-LogDump {
    param([string[]]$Paths)
    foreach ($p in $Paths) {
        if ($p -and (Test-Path $p)) {
            $content = Get-Content -Path $p -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
            if (-not [string]::IsNullOrWhiteSpace($content)) {
                Write-Host "----- $(Split-Path -Leaf $p) -----" -ForegroundColor DarkYellow
                Write-Host $content.TrimEnd()
            }
        }
    }
}

function Show-FullConfig {
    param(
        [string]$SrvHost,
        [int]$SrvPort,
        [string]$ListenHost,
        [int]$ListenPort,
        [string]$DispHost,
        [string]$ApiKey,
        [string]$CorsOrigins,
        [int]$ServerPid,
        [int]$McpPid,
        [string]$ModeLabel,
        [string]$LogDirectory
    )

    $corsDisplay = if ($CorsOrigins -eq '*') {
        '* (允许所有跨域请求)'
    } elseif ([string]::IsNullOrWhiteSpace($CorsOrigins)) {
        '(未启用跨域)'
    } else {
        $CorsOrigins
    }

    $streamableJson = @"
{
  "mcpServers": {
    "cuc": {
      "type": "http",
      "url": "http://${DispHost}:${ListenPort}/mcp",
      "headers": {
        "X-API-Key": "${ApiKey}"
      }
    }
  }
}
"@

    $sseJson = @"
{
  "mcpServers": {
    "cuc": {
      "url": "http://${DispHost}:${ListenPort}/sse?key=${ApiKey}"
    }
  }
}
"@

    Write-Host ''
    Write-Host '==================================================' -ForegroundColor Cyan
    Write-Host "cuc-server 与 cuc-mcp 已启动 ($ModeLabel)" -ForegroundColor Green
    Write-Host "cuc-server     : http://${SrvHost}:${SrvPort} (PID: $ServerPid)"
    Write-Host "cuc-mcp        : http://${ListenHost}:${ListenPort} (PID: $McpPid)"
    Write-Host "CORS (Origins) : $corsDisplay"
    Write-Host "CUC_MCP_KEY    : $ApiKey"
    Write-Host "日志目录       : $LogDirectory"
    Write-Host '==================================================' -ForegroundColor Cyan
    Write-Host ''
    Write-Host '1) Streamable HTTP 客户端配置 (推荐，完整 mcpServers JSON):' -ForegroundColor Yellow
    Write-Host $streamableJson
    Write-Host ''
    Write-Host '2) 旧版 SSE 客户端配置 (完整 mcpServers JSON):' -ForegroundColor Yellow
    Write-Host $sseJson
    Write-Host ''
    Write-Host '3) Claude Code CLI 添加命令:' -ForegroundColor Yellow
    Write-Host "claude mcp add --transport http cuc http://${DispHost}:${ListenPort}/mcp --header `"X-API-Key: ${ApiKey}`""
    Write-Host ''
}

function Write-TaggedLogLine {
    param(
        [string]$Tag,
        [string]$Line,
        [string]$Color
    )
    $prefix = "[$Tag] "
    if ($Line.StartsWith($prefix)) {
        Write-Host $Line -ForegroundColor $Color
    } else {
        Write-Host "$prefix$Line" -ForegroundColor $Color
    }
}

function Watch-LogFiles {
    param(
        [hashtable[]]$Sources,
        [int[]]$WatchPids = @(),
        [int]$InitialTail = -1,
        [switch]$FailOnProcessExit
    )

    $trackers = @()
    foreach ($src in $Sources) {
        $trackers += [PSCustomObject]@{
            Name     = $src.Name
            Path     = $src.Path
            Color    = $src.Color
            Position = [long]0
            Buffer   = ''
        }
    }

    # 如果指定了初始尾行数 (如 logs 子命令)，先输出末尾若干行并将偏移置到文件末尾
    if ($InitialTail -ge 0) {
        foreach ($t in $trackers) {
            if (Test-Path $t.Path) {
                try {
                    $fi = Get-Item -Path $t.Path -ErrorAction Stop
                    if ($InitialTail -gt 0 -and $fi.Length -gt 0) {
                        $lines = Get-Content -Path $t.Path -Tail $InitialTail -Encoding UTF8 -ErrorAction SilentlyContinue
                        foreach ($line in $lines) {
                            if ($null -ne $line -and $line -ne '') {
                                Write-TaggedLogLine -Tag $t.Name -Line $line -Color $t.Color
                            }
                        }
                    }
                    $t.Position = $fi.Length
                } catch {}
            }
        }
    }

    while ($true) {
        $hadOutput = $false
        foreach ($t in $trackers) {
            if (-not (Test-Path $t.Path)) { continue }
            try {
                $fs = [System.IO.FileStream]::new(
                    $t.Path,
                    [System.IO.FileMode]::Open,
                    [System.IO.FileAccess]::Read,
                    ([System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete)
                )
                try {
                    if ($fs.Length -lt $t.Position) {
                        $t.Position = 0
                        $t.Buffer = ''
                    }
                    if ($fs.Length -gt $t.Position) {
                        $fs.Seek($t.Position, [System.IO.SeekOrigin]::Begin) | Out-Null
                        $reader = [System.IO.StreamReader]::new($fs, [System.Text.Encoding]::UTF8, $true)
                        $chunk = $reader.ReadToEnd()
                        $t.Position = $fs.Position
                        if ($chunk) {
                            $hadOutput = $true
                            $combined = $t.Buffer + $chunk
                            $parts = $combined -split "`r?`n", -1
                            for ($i = 0; $i -lt ($parts.Length - 1); $i++) {
                                Write-TaggedLogLine -Tag $t.Name -Line $parts[$i] -Color $t.Color
                            }
                            $t.Buffer = $parts[$parts.Length - 1]
                        }
                    }
                } finally {
                    $fs.Dispose()
                }
            } catch {
                # 文件正在写入或暂不可读，下个周期重试
            }
        }

        if ($WatchPids.Count -gt 0) {
            $dead = @()
            foreach ($wpid in $WatchPids) {
                if (-not (Test-ProcessAlive $wpid)) {
                    $dead += $wpid
                }
            }
            if ($FailOnProcessExit -and $dead.Count -gt 0) {
                # 再刷一次缓冲区剩余行
                foreach ($t in $trackers) {
                    if ($t.Buffer) {
                        Write-TaggedLogLine -Tag $t.Name -Line $t.Buffer -Color $t.Color
                        $t.Buffer = ''
                    }
                }
                return $false
            }
            if (-not $FailOnProcessExit -and $dead.Count -eq $WatchPids.Count) {
                Write-Host '后台服务进程已全部退出，停止日志监控。' -ForegroundColor Yellow
                return $true
            }
        }

        if (-not $hadOutput) {
            Start-Sleep -Milliseconds 150
        }
    }
}

function Invoke-StopDaemon {
    param([switch]$QuietIfStopped)
    $state = Read-State
    if (-not $state) {
        if (-not $QuietIfStopped) {
            Write-Host '未检测到正在运行的后台 MCP 服务。' -ForegroundColor Yellow
        }
        return
    }

    $mcpAlive = Test-ProcessAlive ([int]$state.mcpPid)
    $srvAlive = Test-ProcessAlive ([int]$state.serverPid)

    if ($mcpAlive) {
        Write-Host "正在停止 cuc-mcp (PID: $($state.mcpPid))..."
        Stop-ProcessSafe -ProcessId ([int]$state.mcpPid) -Label 'cuc-mcp'
    }
    if ($srvAlive) {
        Write-Host "正在停止 cuc-server (PID: $($state.serverPid))..."
        Stop-ProcessSafe -ProcessId ([int]$state.serverPid) -Label 'cuc-server'
    }

    Remove-StateFile
    if ($mcpAlive -or $srvAlive) {
        Write-Host '后台服务已停止。' -ForegroundColor Green
    } elseif (-not $QuietIfStopped) {
        Write-Host '后台服务进程已不存在，已清理残留状态文件。' -ForegroundColor Yellow
    }
}

function Invoke-Status {
    $state = Read-State
    if (-not $state) {
        Write-Host '状态: 未运行 (无后台实例记录)' -ForegroundColor Yellow
        return
    }

    $srvAlive = Test-ProcessAlive ([int]$state.serverPid)
    $mcpAlive = Test-ProcessAlive ([int]$state.mcpPid)
    $probe = Get-ProbeHost $state.mcpHost

    $healthText = '不可达'
    if ($mcpAlive) {
        try {
            $resp = Invoke-WebRequest -Uri "http://${probe}:$($state.mcpPort)/health" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
            $healthText = "正常 ($($resp.Content))"
        } catch {
            $healthText = '异常 (健康检查失败)'
        }
    }

    Write-Host '==================================================' -ForegroundColor Cyan
    Write-Host "cuc-server     : http://$($state.serverHost):$($state.serverPort) [$(if ($srvAlive) { '运行中' } else { '已退出' }), PID: $($state.serverPid)]"
    Write-Host "cuc-mcp        : http://$($state.mcpHost):$($state.mcpPort) [$(if ($mcpAlive) { '运行中' } else { '已退出' }), PID: $($state.mcpPid)]"
    Write-Host "健康检查       : $healthText"
    Write-Host "CORS (Origins) : $(if ($state.origins) { $state.origins } else { '(未启用)' })"
    Write-Host "启动时间       : $($state.startedAt)"
    Write-Host "日志目录       : $($state.logDir)"
    Write-Host '==================================================' -ForegroundColor Cyan
}

function Invoke-Config {
    $state = Read-State
    if (-not $state) {
        throw '未检测到后台运行中的服务。请先使用 -Background 启动服务。'
    }
    $srvAlive = Test-ProcessAlive ([int]$state.serverPid)
    $mcpAlive = Test-ProcessAlive ([int]$state.mcpPid)
    if (-not ($srvAlive -and $mcpAlive)) {
        Write-Host '警告: 后台服务进程已不完整或已退出，以下为上次记录的配置:' -ForegroundColor Yellow
    }
    Show-FullConfig `
        -SrvHost $state.serverHost `
        -SrvPort ([int]$state.serverPort) `
        -ListenHost $state.mcpHost `
        -ListenPort ([int]$state.mcpPort) `
        -DispHost $state.displayHost `
        -ApiKey $state.mcpKey `
        -CorsOrigins $state.origins `
        -ServerPid ([int]$state.serverPid) `
        -McpPid ([int]$state.mcpPid) `
        -ModeLabel '后台运行' `
        -LogDirectory $state.logDir
}

function Invoke-Logs {
    $state = Read-State
    if (-not $state) {
        throw '未检测到后台服务记录。请先使用 -Background 启动服务，或在前台直接运行脚本查看实时日志。'
    }
    Write-Host "正在实时监控后台日志 (目录: $($state.logDir))，按 Ctrl+C 退出监控 (不会停止后台服务)..." -ForegroundColor Cyan
    Write-Host '--------------------------------------------------'
    $sources = @(
        @{ Name = 'cuc-server';     Path = $state.logFiles.serverOut; Color = 'Cyan' },
        @{ Name = 'cuc-server';     Path = $state.logFiles.serverErr; Color = 'DarkCyan' },
        @{ Name = 'cuc-mcp';        Path = $state.logFiles.mcpOut;    Color = 'Green' },
        @{ Name = 'cuc-mcp';        Path = $state.logFiles.mcpErr;    Color = 'Gray' }
    )
    Watch-LogFiles -Sources $sources -WatchPids @([int]$state.serverPid, [int]$state.mcpPid) -InitialTail $Tail | Out-Null
}

function Invoke-Start {
    $nodeExe = Ensure-Node

    if ($Background) {
        $existing = Read-State
        if ($existing) {
            $srvAlive = Test-ProcessAlive ([int]$existing.serverPid)
            $mcpAlive = Test-ProcessAlive ([int]$existing.mcpPid)
            if ($srvAlive -or $mcpAlive) {
                throw "检测到已有后台服务在运行 (server PID: $($existing.serverPid), mcp PID: $($existing.mcpPid))。请先执行 stop、restart，或使用 config/logs 查看。"
            }
            Remove-StateFile
        }
    }

    $effectiveServerKey = if ($ServerKey) { $ServerKey } else { New-RandomKey }
    $effectiveMcpKey = if ($McpKey) { $McpKey } else { New-RandomKey }
    $serverUrl = "http://${ServerHost}:${ServerPort}"
    $probeHost = Get-ProbeHost $McpHost
    $displayHost = Get-DisplayHost $McpHost

    $logDir = if ($Background) {
        $DaemonLogDir
    } else {
        Join-Path $StateRoot "fg-$PID"
    }
    if (-not (Test-Path $logDir)) {
        New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    }

    $serverOutLog = Join-Path $logDir 'cuc-server.out.log'
    $serverErrLog = Join-Path $logDir 'cuc-server.err.log'
    $mcpOutLog    = Join-Path $logDir 'cuc-mcp.out.log'
    $mcpErrLog    = Join-Path $logDir 'cuc-mcp.err.log'

    # 清理旧日志文件，避免读到历史日志
    foreach ($f in @($serverOutLog, $serverErrLog, $mcpOutLog, $mcpErrLog)) {
        [System.IO.File]::WriteAllText($f, '', [System.Text.UTF8Encoding]::new($false))
    }

    $serverProc = $null
    $mcpProc = $null
    $startedOk = $false

    try {
        Write-Host "[1/3] 正在启动 cuc-server (${ServerHost}:${ServerPort})..." -ForegroundColor Cyan
        $serverScript = Join-Path $RootDir 'bin\cuc-server.js'
        $serverProc = Start-NodeWithEnv -NodeExe $nodeExe `
            -ArgumentList @($serverScript) `
            -EnvVars @{
                'CUC_SERVER_HOST' = $ServerHost
                'CUC_SERVER_PORT' = "$ServerPort"
                'CUC_SERVER_KEY'  = $effectiveServerKey
            } `
            -StdoutPath $serverOutLog `
            -StderrPath $serverErrLog

        if (-not (Wait-TcpPort -TargetHost (Get-ProbeHost $ServerHost) -TargetPort $ServerPort -ProcessId $serverProc.Id)) {
            Write-Host 'cuc-server 启动失败，日志如下:' -ForegroundColor Red
            Show-LogDump @($serverOutLog, $serverErrLog)
            throw 'cuc-server 未能在预期时间内就绪'
        }

        Write-Host "[2/3] 正在启动 cuc-mcp (${McpHost}:${Port}, CORS Origins: $(if ($Origins) { $Origins } else { '(disabled)' }))..." -ForegroundColor Cyan
        $mcpScript = Join-Path $RootDir 'mcp\bin\cuc-mcp.js'
        $mcpProc = Start-NodeWithEnv -NodeExe $nodeExe `
            -ArgumentList @($mcpScript, '--http', '--host', $McpHost, '--port', "$Port") `
            -EnvVars @{
                'CUC_SERVER_URL'  = $serverUrl
                'CUC_SERVER_KEY'  = $effectiveServerKey
                'CUC_MCP_KEY'     = $effectiveMcpKey
                'CUC_MCP_ORIGINS' = $Origins
            } `
            -StdoutPath $mcpOutLog `
            -StderrPath $mcpErrLog

        if (-not (Wait-HealthEndpoint -TargetHost $probeHost -TargetPort $Port -ProcessId $mcpProc.Id)) {
            Write-Host 'cuc-mcp 启动失败，日志如下:' -ForegroundColor Red
            Show-LogDump @($mcpOutLog, $mcpErrLog)
            throw 'cuc-mcp 未能在预期时间内就绪'
        }

        Write-Host '[3/3] 正在验证 MCP 鉴权、初始化接口与跨域配置...' -ForegroundColor Cyan
        try {
            $verifyMsg = Test-McpEndpoint -TargetHost $probeHost -TargetPort $Port -ApiKey $effectiveMcpKey -ConfiguredOrigins $Origins
            Write-Host $verifyMsg -ForegroundColor Green
        } catch {
            Write-Host "MCP 自检失败: $($_.Exception.Message)" -ForegroundColor Red
            Show-LogDump @($serverOutLog, $serverErrLog, $mcpOutLog, $mcpErrLog)
            throw 'MCP 自检失败'
        }

        $startedOk = $true

        Show-FullConfig `
            -SrvHost $ServerHost `
            -SrvPort $ServerPort `
            -ListenHost $McpHost `
            -ListenPort $Port `
            -DispHost $displayHost `
            -ApiKey $effectiveMcpKey `
            -CorsOrigins $Origins `
            -ServerPid $serverProc.Id `
            -McpPid $mcpProc.Id `
            -ModeLabel $(if ($Background) { '后台模式' } else { '前台模式' }) `
            -LogDirectory $logDir

        if ($Background) {
            Save-State @{
                serverPid   = $serverProc.Id
                mcpPid      = $mcpProc.Id
                serverHost  = $ServerHost
                serverPort  = $ServerPort
                mcpHost     = $McpHost
                mcpPort     = $Port
                displayHost = $displayHost
                origins     = $Origins
                mcpKey      = $effectiveMcpKey
                startedAt   = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz')
                logDir      = $logDir
                logFiles    = @{
                    serverOut = $serverOutLog
                    serverErr = $serverErrLog
                    mcpOut    = $mcpOutLog
                    mcpErr    = $mcpErrLog
                }
            }

            Write-Host '服务已在后台持续运行。常用管理命令:' -ForegroundColor Green
            Write-Host '  查看实时日志 : scripts\windows-mcp.cmd logs'
            Write-Host '  查看运行状态 : scripts\windows-mcp.cmd status'
            Write-Host '  再次查看配置 : scripts\windows-mcp.cmd config'
            Write-Host '  停止后台服务 : scripts\windows-mcp.cmd stop'
            return
        }

        Write-Host '按 Ctrl+C 停止服务，以下为实时运行日志:' -ForegroundColor Yellow
        Write-Host '--------------------------------------------------'
        $sources = @(
            @{ Name = 'cuc-server'; Path = $serverOutLog; Color = 'Cyan' },
            @{ Name = 'cuc-server'; Path = $serverErrLog; Color = 'DarkCyan' },
            @{ Name = 'cuc-mcp';    Path = $mcpOutLog;    Color = 'Green' },
            @{ Name = 'cuc-mcp';    Path = $mcpErrLog;    Color = 'Gray' }
        )
        $ok = Watch-LogFiles -Sources $sources -WatchPids @($serverProc.Id, $mcpProc.Id) -InitialTail -1 -FailOnProcessExit
        if (-not $ok) {
            throw '服务进程已意外退出'
        }
    } finally {
        if (-not $Background -or -not $startedOk) {
            if ($mcpProc) { Stop-ProcessSafe -ProcessId $mcpProc.Id -Label 'cuc-mcp' }
            if ($serverProc) { Stop-ProcessSafe -ProcessId $serverProc.Id -Label 'cuc-server' }
            if (-not $Background -and (Test-Path $logDir)) {
                Remove-Item -Path $logDir -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

try {
    switch ($Action) {
        'help'    { Show-Usage }
        'start'   { Invoke-Start }
        'stop'    { Invoke-StopDaemon }
        'restart' {
            Invoke-StopDaemon -QuietIfStopped
            $Background = [switch]::Present
            Invoke-Start
        }
        'status'  { Invoke-Status }
        'logs'    { Invoke-Logs }
        'config'  { Invoke-Config }
    }
} catch {
    Write-Host "错误: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
