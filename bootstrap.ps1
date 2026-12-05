#!/usr/bin/env pwsh
$ErrorActionPreference = 'Stop'

function Step($msg) { Write-Host "▸ $msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "✗ $msg" -ForegroundColor Red; exit 1 }

Step 'Checking Node version'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail 'Node is not installed. Install Node >= 22.5 (22 LTS or 24 LTS) via nvm-windows/fnm/volta.'
}
$requiredMajor = [int]((Get-Content .nvmrc).Trim().TrimStart('v').Split('.')[0])
$versionParts  = (node -v).Trim().TrimStart('v').Split('.')
$currentMajor  = [int]$versionParts[0]
$currentMinor  = [int]$versionParts[1]
if ($currentMajor -lt $requiredMajor -or ($currentMajor -eq 22 -and $currentMinor -lt 5)) {
  Fail "Node v$currentMajor.$currentMinor detected; kontexta requires >= 22.5 (22 LTS or 24 LTS)."
}

Step 'Enabling corepack + pinned pnpm'
$pnpmVersion = ((Get-Content package.json -Raw | ConvertFrom-Json).packageManager).Split('@')[1]
if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) {
  Fail 'corepack is missing. Reinstall Node or run: npm install -g corepack'
}
corepack enable | Out-Null
corepack prepare "pnpm@$pnpmVersion" --activate | Out-Null

Step 'Checking optional C/C++ toolchain'
$hasVc = $false
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (Test-Path $vswhere) {
  $vsPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
  if ($vsPath) { $hasVc = $true }
}
if (-not $hasVc -and (Get-Command cl -ErrorAction SilentlyContinue)) { $hasVc = $true }
if (-not $hasVc) {
  Write-Host '  Note: no Visual Studio C++ toolchain found (SQLite & regex are built-in, so workspace setup continues without it).' -ForegroundColor Yellow
}

Step 'Installing workspace dependencies (pnpm install --frozen-lockfile)'
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { Fail 'pnpm install failed' }

Step 'Building kxta-core'
pnpm -C packages/core build
if ($LASTEXITCODE -ne 0) { Fail 'core build failed' }

Step 'Flagging manual install (lets the dashboard show a real MCP config)'
Join-Path $PSScriptRoot 'apps\mcp\dist\index.js' | Set-Content -Path (Join-Path $PSScriptRoot '.kontexta-manual-mcp') -NoNewline

Write-Host ''
Write-Host '✓ Bootstrap complete.' -ForegroundColor Green
Write-Host '  Next: pnpm dev       Turbopack dev server on :23002'
Write-Host '        pnpm dev:lite  webpack, low-memory alternative'
Write-Host '        pnpm test       run vitest across the workspace'
