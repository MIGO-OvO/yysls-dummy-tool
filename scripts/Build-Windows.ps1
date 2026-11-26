[CmdletBinding()]
param([switch]$SkipInstall, [int]$Jobs = 3)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$rust = rustc -vV
if ($LASTEXITCODE -ne 0 -or $rust -notcontains 'host: x86_64-pc-windows-msvc') {
    throw '请使用 Windows x64 MSVC Rust 工具链。'
}
$env:CARGO_BUILD_JOBS = [string]$Jobs
if (!$SkipInstall) {
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci 失败。' }
}
npm run tauri -- build --ci --bundles nsis --no-sign -- --locked
if ($LASTEXITCODE -ne 0) { throw 'Tauri NSIS 构建失败。' }
cargo build --locked --release --manifest-path src-tauri/Cargo.toml --bin input-check
if ($LASTEXITCODE -ne 0) { throw '输入验收工具构建失败。' }

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installer = Get-ChildItem -LiteralPath 'src-tauri/target/release/bundle/nsis' -Filter "*_${version}_x64-setup.exe" |
    Select-Object -First 1
if (!$installer) { throw '找不到 x64 安装包。' }
$out = New-Item -ItemType Directory -Force 'delivery'
$installerName = "yysls-dummy-tool-${version}-windows-x64-setup.exe"
Copy-Item -LiteralPath $installer.FullName -Destination (Join-Path $out.FullName $installerName) -Force
Copy-Item -LiteralPath 'src-tauri/target/release/input-check.exe' -Destination (Join-Path $out.FullName 'input-check.exe') -Force
$assets = @($installerName, 'input-check.exe')
$assets | ForEach-Object {
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $out.FullName $_)).Hash.ToLowerInvariant()
    "$hash  $_"
} | Set-Content -Encoding ascii -LiteralPath (Join-Path $out.FullName 'SHA256SUMS.txt')
Get-ChildItem -LiteralPath $out.FullName | Select-Object Name, Length
