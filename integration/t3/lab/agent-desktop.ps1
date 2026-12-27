#requires -Version 7.0
# Operator preflight only. No app launch, input or network.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'This helper is pinned to Windows x64.'
}
$root = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'npm'
$exe = Join-Path $root 'node_modules/agent-desktop/bin/agent-desktop-win32-x64.exe'
if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -cne '48A53A92809EA506985AE67D3961327474670964899307E0657CA65AE811192C') {
    throw "Unverified executable. Do not run it. Review $root."
}
$env:AGENT_DESKTOP_HOME = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AskerDo/agent-desktop'
$status = & $exe status | ConvertFrom-Json
if (!$status.ok -or !$status.data.state_root_privacy.ok) { throw 'Check agent-desktop private state before proceeding.' }
$exe
