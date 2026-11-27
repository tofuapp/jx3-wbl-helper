param(
  [int]$Port = 3456,
  [string]$PagesUrl = "https://dengzhuofu.github.io/jx3-wbl-helper/"
)

$ErrorActionPreference = "Stop"
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DataDir = Join-Path $ProjectDir "data"
$ConfigPath = Join-Path $DataDir "server-config.json"

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# 1. 自动读取或生成持久化访问密钥（防止公网暴露被外人操作万宝楼）
$AccessToken = ""
if (Test-Path $ConfigPath) {
  try {
    $cfg = Get-Content $ConfigPath -Raw | ConvertFrom-Json
    if ($cfg.accessToken) { $AccessToken = [string]$cfg.accessToken }
  } catch {}
}

if (-not $AccessToken) {
  $bytes = New-Object byte[] 12
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $AccessToken = ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLower()
  @{ accessToken = $AccessToken } | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8
  Write-Host "`n[安全] 已自动生成持久化访问密钥并保存到 data\server-config.json" -ForegroundColor Green
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  万宝楼角色助手 - 本机后端 + 公网 HTTPS 穿透启动器" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  访问密钥 (ACCESS_TOKEN): $AccessToken" -ForegroundColor Yellow
Write-Host "  GitHub Pages 固定入口 : $PagesUrl" -ForegroundColor Cyan
Write-Host "==========================================================`n" -ForegroundColor Cyan

# 2. 启动 Node 后端（后台子进程）
$env:PORT = "$Port"
$env:ACCESS_TOKEN = $AccessToken

$nodeProc = Start-Process -FilePath "node" -ArgumentList "src/server.js" -WorkingDirectory $ProjectDir -PassThru -NoNewWindow

try {
  Start-Sleep -Seconds 1

  # 3. 检测 cloudflared（优先 PATH，其次项目根目录 cloudflared.exe）
  $cfCmd = Get-Command "cloudflared" -ErrorAction SilentlyContinue
  $cfExe = if ($cfCmd) { $cfCmd.Source } elseif (Test-Path (Join-Path $ProjectDir "cloudflared.exe")) { Join-Path $ProjectDir "cloudflared.exe" } else { $null }

  if (-not $cfExe) {
    Write-Host "[提示] 未检测到 cloudflared，当前仅运行本地/局域网模式。" -ForegroundColor Yellow
    Write-Host "       如需一键公网 HTTPS 穿透给 GitHub Pages 手机连接，请先在 PowerShell 安装：" -ForegroundColor Yellow
    Write-Host "       winget install Cloudflare.cloudflared" -ForegroundColor White
    Write-Host "       （或者你也可以用 cpolar / SakuraFrp 映射本机 $Port 端口）`n" -ForegroundColor Gray
    Write-Host "按 Ctrl+C 停止后端服务..." -ForegroundColor Gray
    Wait-Process -Id $nodeProc.Id
    exit 0
  }

  Write-Host "[穿透] 正在启动 Cloudflare HTTPS 隧道（指向 http://127.0.0.1:$Port）..." -ForegroundColor Green
  $logFile = Join-Path $DataDir "cloudflared.log"
  if (Test-Path $logFile) { Remove-Item $logFile -Force }

  $cfProc = Start-Process -FilePath $cfExe -ArgumentList @("tunnel", "--url", "http://127.0.0.1:$Port", "--logfile", $logFile) -PassThru -NoNewWindow

  $tunnelUrl = $null
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $logFile) {
      $content = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
      if ($content -match "https://[a-z0-9-]+\.trycloudflare\.com") {
        $tunnelUrl = $Matches[0]
        break
      }
    }
  }

  if ($tunnelUrl) {
    $encApi = [uri]::EscapeDataString($tunnelUrl)
    $encTok = [uri]::EscapeDataString($AccessToken)
    $oneClickCloud = "${PagesUrl}?api=${encApi}&token=${encTok}"
    $oneClickDirect = "${tunnelUrl}/?token=${encTok}"

    Write-Host "`n==========================================================" -ForegroundColor Green
    Write-Host "  ✅ 公网 HTTPS 隧道已打通！在手机浏览器打开以下任意链接：" -ForegroundColor Green
    Write-Host "==========================================================" -ForegroundColor Green
    Write-Host "  【方式1：GitHub Pages 一键配好后端（推荐）】" -ForegroundColor Yellow
    Write-Host "  $oneClickCloud`n" -ForegroundColor White
    Write-Host "  【方式2：直接打开隧道网址】" -ForegroundColor Yellow
    Write-Host "  $oneClickDirect`n" -ForegroundColor White
    Write-Host "  后端地址：$tunnelUrl" -ForegroundColor Gray
    Write-Host "  访问密钥：$AccessToken" -ForegroundColor Gray
    Write-Host "==========================================================" -ForegroundColor Green
    Write-Host "保持本窗口打开即可随时用手机操作，按 Ctrl+C 结束服务。`n" -ForegroundColor Gray
  } else {
    Write-Host "[警告] 未在日志中捕获到隧道网址，请查看 data\cloudflared.log" -ForegroundColor Yellow
  }

  Wait-Process -Id $cfProc.Id
} finally {
  if ($cfProc -and -not $cfProc.HasExited) { Stop-Process -Id $cfProc.Id -Force -ErrorAction SilentlyContinue }
  if ($nodeProc -and -not $nodeProc.HasExited) { Stop-Process -Id $nodeProc.Id -Force -ErrorAction SilentlyContinue }
  Write-Host "`n服务与隧道已关闭。" -ForegroundColor Gray
}
