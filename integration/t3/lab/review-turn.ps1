#requires -Version 7.0
# Manual use from a trusted AskerDo checkout. This script never installs a
# helper, edits hook trust, starts a T3 turn or renews a read session.
[CmdletBinding()]
param(
    [string] $ThreadLink,
    [string] $ExpectedScope,
    [string] $RunId,
    [string] $MessageId,
    [string] $RequestHash,
    [string] $Minutes = '15',
    [switch] $CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:reviewStage = 'selection'

# Only fixed guidance reaches the operator. Process errors can include
# credentials, local paths or the text of a selected user request.
function Get-AskerDoReviewGuidance($Stage) {
    switch -CaseSensitive ($Stage) {
        'selection' { return 'Invalid request selection. Copy a fresh command from Help in the AskerDo panel.' }
        'desktop' { return 'Cannot verify a supported local T3 Code desktop or Node 26. No read access requested.' }
        'package' { return 'Finish client missing or changed. Verify the reviewed package for this checkout. No read access requested.' }
        'confirm' { return 'The desktop or selected environment changed. Copy a new command in T3. No read access requested.' }
        'grant' { return 'The T3 read session could not be confirmed. Check active read grants before trying again.' }
        'arming' { return 'Cannot confirm the selected turn. Check the Stop entry and the current request. The read grant can remain until expiry.' }
        default { return 'Finish check ended without a confirmed result. Inspect the original turn before retrying. Read access can remain until expiry.' }
    }
}

function New-AskerDoReviewSelection($Link, $Scope, $Run, $Message, $Request, $Duration) {
    $id = '\A[A-Za-z0-9_][A-Za-z0-9_:-]{0,1023}\z'
    $digest = '\A[a-f0-9]{64}\z'
    if ($Run -isnot [string] -or $Run.Length -gt 1024 -or $Message -isnot [string] -or $Message -cnotmatch $id -or
        $Scope -isnot [string] -or $Scope -cnotmatch $digest -or $Request -isnot [string] -or $Request -cnotmatch $digest -or
        $Duration -isnot [string] -or $Duration -cnotmatch '\A(15|60|240|480)\z' -or
        $Link -isnot [string] -or $Link -cnotmatch '\At3-thread://v2/([A-Za-z0-9_][A-Za-z0-9_:-]{0,1023})/([A-Za-z0-9_][A-Za-z0-9_:-]{0,1023})\z') {
        throw 'Invalid selection.'
    }
    $environment = $Matches[1]
    $prefix = 'run:thread:' + [Uri]::EscapeDataString($Matches[2]) + ':ordinal:'
    if ($Run.StartsWith('run:thread:', [StringComparison]::Ordinal)) {
        if (-not $Run.StartsWith($prefix, [StringComparison]::Ordinal) -or
            $Run.Substring($prefix.Length) -cnotmatch '\A[1-9][0-9]*\z') { throw 'Invalid run.' }
    } elseif ($Run -cnotmatch $id) { throw 'Invalid run.' }
    return @{ Environment = $environment; Link = $Link; Scope = $Scope; Run = $Run; Message = $Message
        Request = $Request; Minutes = $Duration }
}

# The verified desktop releases: each string file
# version and server version pairs with exactly one executable name.
# An [ordered] map matches keys case-insensitively, so test versions with -cin.
function Get-AskerDoReviewBuilds {
    return [ordered]@{ '0.1.16' = 'T3 Code (Beta).exe'; '0.1.19-nightly.20261227.6859' = 'T3 Code (Nightly).exe' }
}

function Resolve-AskerDoReviewTarget($Runtime, $Base) {
    if (($env:T3CODE_HOME -and [IO.Path]::TrimEndingDirectorySeparator($env:T3CODE_HOME) -ne $Base) -or
        $env:VITE_DEV_SERVER_URL -or $Runtime -isnot [Collections.IDictionary] -or $Runtime.Contains('devUrl') -or
        $Runtime['version'] -isnot [long] -or $Runtime.version -ne 1 -or
        ($Runtime['startedAt'] -isnot [datetime] -and ($Runtime['startedAt'] -isnot [string] -or
            $Runtime.startedAt -cnotmatch '\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z\z')) -or
        $Runtime['serverVersion'] -isnot [string] -or $Runtime.serverVersion -cnotin @((Get-AskerDoReviewBuilds).Keys) -or
        $Runtime['pid'] -isnot [long] -or $Runtime.pid -lt 1 -or $Runtime.pid -gt [int]::MaxValue -or
        $Runtime['port'] -isnot [long] -or $Runtime.port -lt 1 -or $Runtime.port -gt 65535 -or
        $Runtime['origin'] -isnot [string] -or
        $Runtime.origin -cnotmatch '\Ahttp://(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\z') {
        throw 'Unexpected server.'
    }
    $address = $Matches[1].Trim('[', ']')
    # T3's network access setting records this host beside a loopback origin.
    # Requests still go to the loopback address only.
    $exposed = $address -ceq '127.0.0.1' -and $Runtime['host'] -is [string] -and $Runtime.host -ceq '0.0.0.0'
    if ([int]$Matches[2] -ne $Runtime.port -or
        ($Runtime.Contains('host') -and !$exposed -and ($Runtime.host -isnot [string] -or $Runtime.host -cne $address)) -or
        ($env:T3CODE_HOST -and $env:T3CODE_HOST -cne $address) -or
        ($env:T3CODE_PORT -and $env:T3CODE_PORT -cne [string]$Runtime.port)) {
        throw 'Unexpected address.'
    }
    return @{ Origin = $Runtime.origin; Address = $address; Exposed = $exposed; Port = $Runtime.port; ServerPid = $Runtime.pid
        Version = $Runtime.serverVersion }
}

# The runtime's own loopback listener, plus the wildcard one only when the
# runtime records network access. Each appears once and has the same owner.
function Test-AskerDoReviewListeners($Target, $Listeners) {
    $expected = @($Target.Address)
    if ($Target.Exposed) { $expected += '0.0.0.0' }
    if (@($Listeners).Count -ne $expected.Count) { return $false }
    foreach ($address in $expected) {
        if (@($Listeners | Where-Object { $_.LocalAddress -ceq $address -and $_.LocalPort -eq $Target.Port -and
            $_.OwningProcess -eq $Target.ServerPid }).Count -ne 1) { return $false }
    }
    return $true
}

function Assert-AskerDoReviewOwner($Target, $App, $ProcessPath, $Version, $Listeners) {
    $builds = Get-AskerDoReviewBuilds
    if ($ProcessPath -isnot [string] -or $ProcessPath -ne $App -or $Target.Version -isnot [string] -or
        $Target.Version -cnotin @($builds.Keys) -or [IO.Path]::GetFileName($App) -cne $builds[$Target.Version] -or
        $Version -isnot [string] -or $Version -cne $Target.Version -or
        !(Test-AskerDoReviewListeners $Target $Listeners)) { throw 'Unexpected desktop.' }
}

function Assert-AskerDoReviewDescriptor($Selection, $Target, $Descriptor) {
    if ($Descriptor -isnot [Collections.IDictionary] -or $Descriptor['environmentId'] -isnot [string] -or
        $Descriptor.environmentId -cne $Selection.Environment -or $Descriptor['serverVersion'] -isnot [string] -or
        $Target.Version -isnot [string] -or $Descriptor.serverVersion -cne $Target.Version -or $Descriptor['orchestrationProtocolVersion'] -isnot [long] -or
        $Descriptor.orchestrationProtocolVersion -ne 2) { throw 'Unexpected environment.' }
}

function Get-AskerDoReviewFile($Path) {
    if ($Path -cnotmatch '\A[A-Za-z]:\\') { throw 'Expected a local file.' }
    $file = Get-Item -LiteralPath $Path -Force
    if ($file -isnot [IO.FileInfo] -or $file.LinkType -or $file.Length -lt 1 -or
        ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe file.' }
    for ($dir = $file.Directory; $dir; $dir = $dir.Parent) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe path.' }
    }
    return $file
}

function Get-AskerDoReviewContext($Selection) {
    $profileDir = [Environment]::GetFolderPath('UserProfile')
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    if ($env:USERPROFILE -ne $profileDir -or $env:LOCALAPPDATA -ne $local) { throw 'Unexpected profile.' }
    $base = Join-Path $profileDir '.t3'
    $install = Join-Path $local 'Programs/t3code'
    # Exactly one supported executable may be installed; two are ambiguous.
    $apps = @((Get-AskerDoReviewBuilds).Values | ForEach-Object { Join-Path $install $_ } |
        Where-Object { Test-Path -LiteralPath $_ })
    if ($apps.Count -ne 1) { throw 'Expected one desktop.' }
    $app = Get-AskerDoReviewFile $apps[0]
    $archive = Get-AskerDoReviewFile (Join-Path $install 'resources/server.asar')
    $node = Get-AskerDoReviewFile (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'nodejs/node.exe')
    $entry = Get-AskerDoReviewFile ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../provider/review-host.mjs')))
    $runtime = Get-AskerDoReviewFile (Join-Path $base 'userdata/server-runtime.json')
    if ($node.VersionInfo.FileMajorPart -ne 26 -or $runtime.Length -gt 65536) { throw 'Unexpected runtime.' }
    $raw = [IO.File]::ReadAllText($runtime.FullName)
    $target = Resolve-AskerDoReviewTarget ($raw | ConvertFrom-Json -AsHashtable -Depth 12) $base
    $owner = Get-Process -Id $target.ServerPid
    $listeners = @(Get-NetTCPConnection -LocalPort $target.Port -State Listen)
    Assert-AskerDoReviewOwner $target $app.FullName $owner.Path $owner.MainModule.FileVersionInfo.FileVersion $listeners

    # Only the verified loopback listener may receive this unauthenticated request.
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseProxy = $false
    $handler.UseCookies = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(5)
    $client.MaxResponseContentBufferSize = 65536
    try {
        $body = $client.GetStringAsync($target.Origin + '/.well-known/t3/environment').GetAwaiter().GetResult()
        Assert-AskerDoReviewDescriptor $Selection $target ($body | ConvertFrom-Json -AsHashtable -Depth 12)
    } finally { $client.Dispose() }
    if ($owner.HasExited -or [IO.File]::ReadAllText($runtime.FullName) -cne $raw) { throw 'Changed server.' }
    return @{ Base = $base; App = $app.FullName; Archive = $archive.FullName; Origin = $target.Origin
        Node = $node.FullName; Entry = $entry.FullName; Stamp = $raw; Started = $owner.StartTime.Ticks }
}

function New-AskerDoReviewProcess($Executable, $Arguments, $Directory) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $Executable
    $info.WorkingDirectory = $Directory
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($argument in $Arguments) { $info.ArgumentList.Add($argument) }
    foreach ($name in @($info.Environment.Keys)) {
        if ($name -notmatch '\A(SystemRoot|WINDIR|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|HOME)\z') {
            [void]$info.Environment.Remove($name)
        }
    }
    return $info
}

function New-AskerDoReviewHost($Context, $Selection) {
    return New-AskerDoReviewProcess $Context.Node @($Context.Entry, '--url', $Context.Origin,
        '--thread', $Selection.Link, '--scope', $Selection.Scope, '--run', $Selection.Run,
        '--message', $Selection.Message, '--request', $Selection.Request, '--minutes', $Selection.Minutes
    ) ([IO.Path]::GetDirectoryName($Context.Entry))
}

function New-AskerDoReviewIssuer($Context, $Selection) {
    # The explicit scope replaces the CLI defaults. Never omit --ttl, whose
    # upstream default is 30 days. No renewal or longer fallback is allowed.
    $bin = Join-Path $Context.Archive 'apps/server/dist/bin.mjs'
    $auth = New-AskerDoReviewProcess $Context.App @($bin, 'auth', 'session', 'issue', '--base-dir', $Context.Base,
        '--scope', 'orchestration:read', '--ttl', ($Selection.Minutes + 'm'), '--label', 'AskerDo turn review', '--json'
    ) $Context.Base
    $auth.Environment['ELECTRON_RUN_AS_NODE'] = '1'
    $auth.Environment['T3CODE_HOME'] = $Context.Base
    $auth.CreateNoWindow = $true
    return $auth
}

function Close-AskerDoReviewProcess($Child) {
    if (!$Child) { return }
    try {
        if (!$Child.HasExited -and !$Child.WaitForExit(1500)) { $Child.Kill() }
    } finally { $Child.Dispose() }
}

function Test-AskerDoReviewHelper($Context, $Selection) {
    $info = New-AskerDoReviewHost $Context $Selection
    $info.ArgumentList.Add('--check')
    $info.CreateNoWindow = $true
    $probe = [Diagnostics.Process]::Start($info)
    try {
        $probe.StandardInput.Close()
        $null = $probe.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
        $result = $probe.StandardOutput.ReadToEndAsync()
        return ($probe.WaitForExit(15000) -and $probe.ExitCode -eq 0 -and $result.Wait(2000) -and
            $result.Result -cmatch '\Aready\r?\n\z')
    } finally { Close-AskerDoReviewProcess $probe }
}

function Confirm-AskerDoReview($Selection) {
    if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) { return $false }
    [Console]::WriteLine("Allow one finish review of Codex request $($Selection.Request.Substring(0,12))?")
    [Console]::WriteLine("T3 grants read access to this local environment for $($Selection.Minutes) minutes, even if you close this window.")
    [Console]::WriteLine('AskerDo checks only the selected turn. It cannot renew access or start a new turn.')
    [Console]::WriteLine('Delivery requires a trusted Stop hook in Codex and this foreground host.')
    [Console]::WriteLine('This check cannot confirm hook trust. Proceed only from a trusted checkout if work may continue.')
    [Console]::Write('Type REVIEW to allow this, or press Enter to cancel. ')
    return [string]::Equals([Console]::ReadLine(), 'REVIEW', [StringComparison]::Ordinal)
}

function Send-AskerDoReviewSession($Issuer, $Worker) {
    # Only a successful issuer can finish a frame. Keep its bytes in a
    # non-expandable buffer and reserve the final NUL for this launcher.
    $bytes = [byte[]]::new(16385)
    $buffer = [IO.MemoryStream]::new($bytes, 0, 16384, $true)
    try {
        $transfer = $Issuer.StandardOutput.BaseStream.CopyToAsync($buffer)
        if (!$transfer.Wait(20000) -or !$Issuer.WaitForExit(2000) -or $Issuer.ExitCode -ne 0) { throw 'No grant.' }
        $length = [int]$buffer.Position
        if (!$length -or [Array]::IndexOf($bytes, [byte]0, 0, $length) -ge 0) { throw 'No grant.' }
        $pipe = $Worker.StandardInput.BaseStream
        if (!$pipe.WriteAsync($bytes, 0, ($length + 1)).Wait(2000)) { throw 'No grant.' }
        $pipe.Flush()
    } finally {
        $buffer.Dispose()
        [Array]::Clear($bytes, 0, $bytes.Length)
    }
}

function Invoke-AskerDoReviewPair($Context, $Selection) {
    $worker = $issuer = $null
    try {
        $script:reviewStage = 'grant'
        $worker = [Diagnostics.Process]::Start((New-AskerDoReviewHost $Context $Selection))
        $null = $worker.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
        $issuer = [Diagnostics.Process]::Start((New-AskerDoReviewIssuer $Context $Selection))
        $issuer.StandardInput.Close()
        $null = $issuer.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
        # The open writer now proves this foreground controller is still here.
        Send-AskerDoReviewSession $issuer $worker
        $script:reviewStage = 'arming'
        $first = $worker.StandardOutput.ReadLineAsync()
        if (!$first.Wait(20000) -or $first.Result -cne 'armed') { throw 'No review.' }
        $script:reviewStage = 'active'
        Write-Output 'One review is ready for this request. Keep this terminal open. Press Ctrl+C to cancel.'
        $last = $worker.StandardOutput.ReadLineAsync()
        $clock = [Diagnostics.Stopwatch]::StartNew()
        # Yield control to PowerShell between waits so Ctrl+C stays responsive.
        while (!$last.Wait(200)) {
            if ($clock.Elapsed.TotalMinutes -ge [int]$Selection.Minutes) { throw 'Review ended.' }
        }
        $extra = $worker.StandardOutput.ReadToEndAsync()
        if (!$worker.WaitForExit(3000) -or $worker.ExitCode -ne 0 -or !$extra.Wait(2000) -or $extra.Result) {
            throw 'Review stopped.'
        }
        switch -CaseSensitive ($last.Result) {
            'used' { Write-Output 'One reminder was issued. Delivery and continuation depend on Codex.' }
            'spent' { Write-Output 'The one-time review was used. AskerDo could not confirm it sent a reminder. Check the original turn.' }
            'cancelled' { Write-Output 'Review cancelled.' }
            'expired' { Write-Output 'The review window expired.' }
            'unavailable' { Write-Output 'The selected turn is no longer available for review.' }
            default { throw 'Review unavailable.' }
        }
    } finally {
        try {
            if ($worker) { $worker.StandardInput.BaseStream.Close() }
        } finally {
            try { Close-AskerDoReviewProcess $worker }
            finally { Close-AskerDoReviewProcess $issuer }
        }
    }
}

function Invoke-AskerDoReview($Selection, $ProbeOnly) {
    $script:reviewStage = 'desktop'
    $context = Get-AskerDoReviewContext $Selection
    $script:reviewStage = 'package'
    if (!(Test-AskerDoReviewHelper $context $Selection)) { throw 'Helper unavailable.' }
    if ($ProbeOnly) {
        Write-Output 'Local finish check verified. No T3 read session requested.'
        Write-Output 'Delivery still requires a trusted Stop hook in Codex and a running foreground review host.'
        return
    }
    $script:reviewStage = 'confirm'
    if (!(Confirm-AskerDoReview $Selection)) { return }
    # Consent can take time. Recheck the actual server before any grant.
    $current = Get-AskerDoReviewContext $Selection
    foreach ($key in @('Stamp', 'Started', 'Origin', 'Base', 'App', 'Archive', 'Node', 'Entry')) {
        if ($current[$key] -cne $context[$key]) { throw 'Changed desktop.' }
    }
    Invoke-AskerDoReviewPair $current $Selection
}

try {
    if (!$IsWindows) { exit 1 }
    $selection = New-AskerDoReviewSelection $ThreadLink $ExpectedScope $RunId $MessageId $RequestHash $Minutes
    Invoke-AskerDoReview $selection $CheckOnly
} catch {
    # Never echo a token, raw child output, invalid selector or local path.
    if (![Console]::IsOutputRedirected) {
        [Console]::WriteLine((Get-AskerDoReviewGuidance $script:reviewStage))
    }
    exit 1
}
