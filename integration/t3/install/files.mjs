// The package file's own script and the command it leaves behind. The target has
// no Node until the package is unpacked, so this part is batch and PowerShell 5.1, and sh on a Mac.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hasChip, wrongChip } from '../../../lib/mac-chips.mjs';
import { requirement } from './codesign.mjs';

const crlf = text => text.replace(/\r?\n/g, '\r\n');

// Every file below folder by its relative name, refusing links.
export function treeHashes(folder) {
  const found = {};
  (function visit(dir) {
    for (const name of readdirSync(join(folder, dir)).sort()) {
      const file = dir ? dir + '/' + name : name;
      const info = lstatSync(join(folder, file));
      if (info.isDirectory()) visit(file);
      else if (info.isFile()) found[file] = createHash('sha256').update(readFileSync(join(folder, file))).digest('hex');
      else throw new Error('Unexpected link: ' + file);
    }
  })('');
  return found;
}

const unpack = ({ size, sha256 }) => String.raw`#setup-begin
$ErrorActionPreference = 'Stop'
$file = $env:PACKAGE
$stage = $env:STAGE
$clicked = 0
try {
  $shell = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
  $from = (Get-CimInstance Win32_Process -Filter "ProcessId=$shell").ParentProcessId
  if ((Get-Process -Id $from).ProcessName -eq 'explorer') { $clicked = 2 }
} catch { }
function Stop-Setup($text) { Write-Host ''; Write-Host $text; Write-Host 'Nothing was installed or changed.'; exit (1 + $clicked) }
$need = 1500MB
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($stage))
if ($drive.AvailableFreeSpace -lt $need) { Stop-Setup "This needs 1.5 GB free on drive $($drive.Name) while it works. Free some space, then run it again." }
Write-Host 'Checking the package...'
$source = [IO.File]::OpenRead($file)
try {
  if ($source.Length -le ${size}) { Stop-Setup 'This package is incomplete. Copy it again from where you got it, then run it again.' }
  [void]$source.Seek(-${size}, [IO.SeekOrigin]::End)
  [void][IO.Directory]::CreateDirectory($stage)
  $zip = Join-Path $stage 'payload.zip'
  $target = [IO.File]::Create($zip)
  try { $source.CopyTo($target, 4MB) } finally { $target.Dispose() }
} finally { $source.Dispose() }
$hash = [Security.Cryptography.SHA256]::Create()
$read = [IO.File]::OpenRead($zip)
try { $got = [BitConverter]::ToString($hash.ComputeHash($read)).Replace('-', '').ToLowerInvariant() } finally { $read.Dispose() }
if ($got -ne '${sha256}') { Stop-Setup 'This package is damaged or was changed after it was made. Copy it again from where you got it. If it fails again, ask whoever gave it to you for a new one.' }
Write-Host 'Unpacking...'
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage)
  [IO.File]::Delete($zip)
} catch { Stop-Setup "The package could not be unpacked to $stage. $($_.Exception.InnerException.Message)" }
$node = Get-AuthenticodeSignature -LiteralPath (Join-Path $stage 'node\node.exe')
if ($node.Status -ne 'Valid' -or $node.SignerCertificate.Subject -notmatch 'O=OpenJS Foundation,') { Stop-Setup 'The program this setup runs on could not be verified by Windows. Copy the package again, then run it again.' }
exit $clicked
#setup-end`;

const reader = '$s=[IO.File]::OpenRead($env:PACKAGE);$b=New-Object byte[] 32768;$n=$s.Read($b,0,32768);$s.Close();' +
  "$t=[Text.Encoding]::ASCII.GetString($b,0,$n);$i=$t.LastIndexOf('#setup-'+'begin');$j=$t.LastIndexOf('#setup-'+'end');" +
  "if($i -lt 0 -or $j -lt $i){Write-Host 'This package is damaged. Copy it again from where you got it. Nothing was installed or changed.';exit 1};" +
  '& ([ScriptBlock]::Create($t.Substring($i,$j-$i)))';

// What a package says about itself, readable without unpacking it.
const NODE_TEAM = 'HX7739G8FX';
const HEAD = 'rem askerdo-package ', MAC_HEAD = '# askerdo-package ';
export function headOf(text) {
  const line = text.split(/\r?\n/).find(row => row.startsWith(HEAD) || row.startsWith(MAC_HEAD));
  try {
    const { id, t3, made, size, chip } = JSON.parse(line.slice(line.indexOf('{')));
    return /^[\w.-]{1,80}$/.test(id) && [t3, made].every(v => typeof v === 'string') && Number.isSafeInteger(size) ? { id, t3, made, size, ...chip && { chip } } : null;
  } catch { return null; }
}

// The released package is a program, because a .cmd cannot carry a Windows signature. It does what the script above does
// (program/main.rs). The package starts where the program's last part ends.
export function endOfProgram(bytes) {
  const pe = bytes.readUInt32LE(60), table = pe + 24 + bytes.readUInt16LE(pe + 20);
  let end = 0;
  for (let i = 0; i < bytes.readUInt16LE(pe + 6); i++) end = Math.max(end, bytes.readUInt32LE(table + i * 40 + 16) + bytes.readUInt32LE(table + i * 40 + 20));
  return end;
}
export function programHead(program, { id, t3, made, size, sha256 }) {
  if (endOfProgram(program) !== program.length) throw new Error('The installer program holds more than its own parts.');
  return Buffer.concat([program, Buffer.from(HEAD + JSON.stringify({ id, t3, made, size, sha256 }) + '\n', 'latin1')]);
}

// Everything after the last line is the zip. cmd never reads that far.
export function launcher({ version, id, t3, made, size, sha256 }) {
  const text = `@echo off
rem AskerDo for T3 Code ${version}. Run this file to install or update. It asks before it changes anything.
${HEAD}${JSON.stringify({ id, t3, made, size })}
setlocal
rem Started from PowerShell 7, Windows PowerShell would load its modules and fail.
set "PSModulePath="
title AskerDo for T3
set "PACKAGE=%~f0"
set "HOME_DIR=%LOCALAPPDATA%\\AskerDo-T3"
set "STAGE=%HOME_DIR%\\work\\%RANDOM%%RANDOM%"
set "DO=%~1"
if not defined DO goto install
if /i "%DO%"=="install" goto install
if /i "%DO%"=="check" goto install
if "%DO:~0,2%"=="--" goto install
if not exist "%HOME_DIR%\\askerdo-t3.cmd" (
  echo AskerDo for T3 is not installed for this Windows user, so there is nothing to change.
  echo Run this file on its own to install it.
  exit /b 1
)
"%HOME_DIR%\\askerdo-t3.cmd" %*
:install
"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "${reader}" <nul
set "CODE=%ERRORLEVEL%"
set "CLICKED="
if %CODE% geq 2 set "CLICKED=1"
if %CODE% equ 0 goto run
if %CODE% equ 2 goto run
set "CODE=1"
goto done
:run
"%STAGE%\\node\\node.exe" "%STAGE%\\app\\integration\\t3\\install\\setup.mjs" %* --stage "%STAGE%"
set "CODE=%ERRORLEVEL%"
:done
if exist "%STAGE%" rd /s /q "%STAGE%"
rd "%HOME_DIR%\\work" 2>nul
rd "%HOME_DIR%" 2>nul
if defined CLICKED pause
exit /b %CODE%
${unpack({ size, sha256 })}
`;
  const bytes = Buffer.from(crlf(text), 'latin1');
  if (bytes.length > 30000 || /[^\x00-\x7f]/.test(text)) throw new Error('The package script must stay short and plain.');
  return bytes;
}

// The same on a Mac, with a .tar.gz after the last line. sh stops at the exit above it. The window Terminal opened stays,
// so nothing waits for a key. Files are for the user alone, which AskerDo's connector asks of its own.
// `chip` is a name in lib/mac-chips.mjs.
export function macLauncher({ version, id, t3, made, size, sha256, chip }) {
  const text = `#!/bin/sh
# AskerDo for T3 Code ${version}. Open this file to install or update. It asks before it changes anything.
${MAC_HEAD}${JSON.stringify({ id, t3, made, size, chip })}
PACKAGE="$(cd "$(/usr/bin/dirname "$0")" && pwd)/\${0##*/}"
export PACKAGE
OWNER="\${ASKERDO_SANDBOX_HOME:-$HOME}"
HOME_DIR="$OWNER/.askerdo/AskerDo-T3"
STAGE="$HOME_DIR/work/$$-$(/bin/date +%s)"
case "\${1:-install}" in
  install|check|--*) ;;
  *)
    if [ ! -x "$HOME_DIR/askerdo-t3" ]; then
      echo 'AskerDo for T3 is not installed for this Mac user, so there is nothing to change.'
      echo 'Open this file on its own to install it.'
      exit 1
    fi
    exec "$HOME_DIR/askerdo-t3" "$@" ;;
esac
quit() { printf '\\n%s\\nNothing was installed or changed.\\n' "$1"; exit 1; }
${hasChip(chip)} || quit '${wrongChip('This file is', chip)}'
clean() { /bin/rm -rf "$STAGE"; /bin/rmdir "$HOME_DIR/work" "$HOME_DIR" "$OWNER/.askerdo" 2>/dev/null; }
trap clean EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
FREE=$(/bin/df -Pk "$OWNER" | /usr/bin/awk 'NR == 2 { print $4 }')
[ "\${FREE:-0}" -ge 1536000 ] || quit 'This needs 1.5 GB free while it works. Free some space, then run it again.'
echo 'Checking the package...'
BEFORE=$(($(/usr/bin/wc -c < "$PACKAGE") - ${size}))
[ "$BEFORE" -gt 1000 ] || quit 'This package is incomplete. Copy it again from where you got it, then run it again.'
# A Mac's tail reads single bytes, 11 seconds each time, so this text is skipped as one block.
archive() { /bin/dd if="$PACKAGE" bs="$BEFORE" skip=1 2>/dev/null; }
GOT=$(archive | /usr/bin/shasum -a 256)
[ "\${GOT%% *}" = '${sha256}' ] || quit 'This package is damaged or was changed after it was made. Copy it again from where you got it. If it fails again, ask whoever gave it to you for a new one.'
echo 'Unpacking...'
(umask 077; /bin/mkdir -p "$STAGE" && archive | /usr/bin/tar -xzf - -C "$STAGE") || quit "The package could not be unpacked to $STAGE."
# It got the date it was packed with, and another setup clears away what looks old.
/usr/bin/touch "$STAGE"
/usr/bin/codesign --verify --strict -R '${requirement(NODE_TEAM)}' "$STAGE/node/node" 2>/dev/null || quit 'The program this setup runs on could not be verified by macOS. Copy the package again, then run it again.'
"$STAGE/node/node" --version >/dev/null 2>&1 || quit 'This Mac cannot run AskerDo for T3. It needs macOS 13.5 or later.'
"$STAGE/node/node" "$STAGE/app/integration/t3/install/setup.mjs" "$@" --stage "$STAGE"
exit $?
`;
  if (text.length > 30000 || /[^\x00-\x7f]/.test(text)) throw new Error('The package script must stay short and plain.');
  return Buffer.from(text, 'latin1');
}

// Which version it runs is read from a file, since cmd reads a script while it runs.
// Exit code 77 is a finished removal: the last step deletes this folder itself.
export const installedCommand = process.platform === 'darwin' ? `#!/bin/sh
# Runs the AskerDo that is installed here.
HERE="$(cd "$(/usr/bin/dirname "$0")" && pwd -P)"
read -r VERSION < "$HERE/current.txt" || exit 1
"$HERE/node/node" "$HERE/versions/$VERSION/integration/t3/install/setup.mjs" "$@"
CODE=$?
[ "$CODE" -eq 77 ] || exit "$CODE"
cd /
exec /bin/rm -rf "$HERE"
` : crlf(`@echo off
setlocal
set "HERE=%~dp0"
set /p VERSION=<"%HERE%current.txt"
"%HERE%node\\node.exe" "%HERE%versions\\%VERSION%\\integration\\t3\\install\\setup.mjs" %*
if %ERRORLEVEL% neq 77 exit /b %ERRORLEVEL%
cd /d "%SystemRoot%"
(goto) 2>nul & rd /s /q "%HERE%."
`);
