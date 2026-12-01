# Runs public/install.ps1 against a fixture release served on 127.0.0.1:
# the latest and a pinned version, the checksum refused, a missing
# executable. On Windows the fixture executable is a copy of Windows's own
# curl.exe (any program that answers --version); elsewhere, a shell script.
# Run by CI's `installers` job on Windows, under PowerShell 7 and Windows
# PowerShell 5.1.
#
#   pwsh -NoProfile -File scripts/install-test.ps1
#
# With PEAL_INSTALL_TEST_RELEASE=1, it installs the real latest release
# instead, from GitHub, as the release workflow does after publishing one.

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$installer = Join-Path (Split-Path -Parent $PSScriptRoot) 'public/install.ps1'
$shell = (Get-Process -Id $PID).Path
$work = Join-Path ([IO.Path]::GetTempPath()) ("peal-install-test-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
$onWindows = [Environment]::OSVersion.Platform -eq 'Win32NT'
$failures = 0

# Runs the installer in a new shell with these environment variables, and
# answers its exit code and output.
function Install-Peal([hashtable] $settings) {
  $saved = @{}
  foreach ($name in $settings.Keys) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name)
    [Environment]::SetEnvironmentVariable($name, $settings[$name])
  }
  try {
    $ErrorActionPreference = 'Continue'
    $output = & $shell -NoProfile -ExecutionPolicy Bypass -File $installer 2>&1 | Out-String
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
  } finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
  }
  [pscustomobject]@{ Code = $code; Output = $output }
}

# The common settings with these ones over them.
function With([hashtable] $base, [hashtable] $over) {
  $merged = $base.Clone()
  foreach ($name in $over.Keys) { $merged[$name] = $over[$name] }
  $merged
}

function Check([string] $name, [bool] $ok, $result) {
  if ($ok) {
    Write-Output "ok - $name"
  } else {
    Write-Output "not ok - $name"
    if ($result) { Write-Output (($result.Output -split "`n" | ForEach-Object { "#   $_" }) -join "`n") }
    $script:failures++
  }
}

$listener = $null
$server = $null
try {
  if ($env:PEAL_INSTALL_TEST_RELEASE -eq '1') {
    $result = Install-Peal @{ PEAL_INSTALL_DIR = (Join-Path $work 'bin'); PEAL_NO_MODIFY_PATH = '1' }
    Check 'the latest release installs' ($result.Code -eq 0 -and $result.Output -match 'Checksum: verified' -and $result.Output -match 'Installed peal v') $result
    if ($env:PEAL_INSTALL_TEST_VERSION) {
      $result = Install-Peal @{ PEAL_INSTALL_DIR = (Join-Path $work 'pinned'); PEAL_VERSION = $env:PEAL_INSTALL_TEST_VERSION; PEAL_NO_MODIFY_PATH = '1' }
      Check 'the released version installs by its number' ($result.Code -eq 0 -and $result.Output.Contains("Installed peal v$($env:PEAL_INSTALL_TEST_VERSION) at")) $result
    }
    if ($failures -ne 0) { exit 1 }
    exit 0
  }

  # A release on disk, laid out as GitHub serves it.
  $releases = Join-Path $work 'releases'
  function New-Release([string] $folder, [string] $version, [bool] $tampered) {
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $asset = Join-Path $folder 'peal-windows-x64.exe'
    if ($onWindows) {
      Copy-Item (Join-Path $env:SystemRoot 'System32\curl.exe') $asset
    } else {
      Set-Content -NoNewline -Path $asset -Value "#!/bin/sh`necho `"peal v$version`"`n"
      chmod 755 $asset
    }
    $hash = (Get-FileHash -Algorithm SHA256 $asset).Hash.ToLowerInvariant()
    if ($tampered) { $hash = '0' * 64 }
    Set-Content -Path (Join-Path $folder 'SHA256SUMS') -Value "$hash  peal-windows-x64.exe"
  }
  New-Release (Join-Path $releases 'latest/download') '9.9.9' $false
  New-Release (Join-Path $releases 'download/peal-cli-v9.9.8') '9.9.8' $false
  New-Release (Join-Path $releases 'download/peal-cli-v9.9.6') '9.9.6' $true
  New-Item -ItemType Directory -Force -Path (Join-Path $releases 'download/peal-cli-v9.9.7') | Out-Null
  Copy-Item (Join-Path $releases 'download/peal-cli-v9.9.8/SHA256SUMS') (Join-Path $releases 'download/peal-cli-v9.9.7/SHA256SUMS')

  # A file server on a free port, listening before the first case, and
  # answering from a runspace of this process.
  $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $probe.Start()
  $port = $probe.LocalEndpoint.Port
  $probe.Stop()
  $listener = [Net.HttpListener]::new()
  $listener.Prefixes.Add("http://127.0.0.1:$port/")
  $listener.Start()
  $server = [PowerShell]::Create().AddScript({
      param($http, $root)
      while ($http.IsListening) {
        try { $context = $http.GetContext() } catch { break }
        $path = [IO.Path]::Combine($root, [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath.TrimStart('/')))
        if ([IO.File]::Exists($path)) {
          $bytes = [IO.File]::ReadAllBytes($path)
          $context.Response.ContentLength64 = $bytes.Length
          $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
          $context.Response.StatusCode = 404
        }
        $context.Response.Close()
      }
    }).AddArgument($listener).AddArgument($releases)
  $null = $server.BeginInvoke()

  $common = @{ PEAL_RELEASES_URL = "http://127.0.0.1:$port"; PEAL_ATTESTATION = 'skip'; PEAL_NO_MODIFY_PATH = '1' }
  $latestHash = (Get-FileHash -Algorithm SHA256 (Join-Path $releases 'latest/download/peal-windows-x64.exe')).Hash

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'bin') })
  $installed = Join-Path (Join-Path $work 'bin') 'peal.exe'
  Check 'the latest release installs in PEAL_INSTALL_DIR' (
    $result.Code -eq 0 -and $result.Output -match 'Checksum: verified' -and $result.Output -match 'Installed ' -and
    (Test-Path $installed) -and (Get-FileHash -Algorithm SHA256 $installed).Hash -eq $latestHash
  ) $result

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'bin') })
  Check 'a second run replaces it' ($result.Code -eq 0 -and @(Get-ChildItem -Force (Join-Path $work 'bin')).Count -eq 1) $result

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'pinned'); PEAL_VERSION = 'v9.9.8' })
  Check 'PEAL_VERSION installs that release' ($result.Code -eq 0 -and (Test-Path (Join-Path (Join-Path $work 'pinned') 'peal.exe'))) $result

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'tampered'); PEAL_VERSION = '9.9.6' })
  Check 'a checksum that does not match installs nothing' (
    $result.Code -ne 0 -and $result.Output -match 'nothing was installed' -and -not (Test-Path (Join-Path $work 'tampered/peal.exe'))
  ) $result

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'missing'); PEAL_VERSION = '9.9.7' })
  Check 'a missing executable installs nothing' ($result.Code -ne 0 -and -not (Test-Path (Join-Path $work 'missing/peal.exe'))) $result

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'none'); PEAL_VERSION = '1.0; rm' })
  Check 'a version that is not one is refused' ($result.Code -ne 0 -and $result.Output -match 'is not a version') $result

  $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'none'); PEAL_ATTESTATION = 'maybe' })
  Check 'an unknown attestation mode is refused' ($result.Code -ne 0 -and $result.Output -match 'PEAL_ATTESTATION takes') $result

  if ($onWindows) {
    # The PATH case, on Windows only, restored afterwards.
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    try {
      $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'onpath'); PEAL_NO_MODIFY_PATH = $null })
      $after = [Environment]::GetEnvironmentVariable('Path', 'User')
      Check 'the folder joins the user PATH once' ($result.Code -eq 0 -and @($after -split ';' | Where-Object { $_ -eq (Join-Path $work 'onpath') }).Count -eq 1) $result
      $result = Install-Peal (With $common @{ PEAL_INSTALL_DIR = (Join-Path $work 'onpath'); PEAL_NO_MODIFY_PATH = $null })
      $again = [Environment]::GetEnvironmentVariable('Path', 'User')
      Check 'a second run leaves the PATH as it is' ($result.Code -eq 0 -and $again -eq $after -and $result.Output -match 'is on your PATH') $result
    } finally {
      [Environment]::SetEnvironmentVariable('Path', $userPath, 'User')
    }
  }
} finally {
  if ($listener) { $listener.Stop(); $listener.Close() }
  if ($server) { $server.Dispose() }
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

if ($failures -ne 0) {
  Write-Output "$failures failed"
  exit 1
}
Write-Output 'every case passed'
