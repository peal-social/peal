# Installs the peal command line on Windows from Peal's GitHub releases.
#
#   irm https://cli.peal.social/install.ps1 | iex
#
# It downloads peal-windows-x64.exe, checks it against the release's
# SHA256SUMS, checks its provenance attestation when the GitHub CLI is
# signed in, puts it at <dir>\peal.exe and adds <dir> to your user PATH.
# It never asks for administrator rights.
#
# Settings, as environment variables set before running it:
#   PEAL_INSTALL_DIR   where to put peal.exe (%LOCALAPPDATA%\Programs\peal\bin)
#   PEAL_VERSION       a release, x.y.z (the latest)
#   PEAL_ATTESTATION   auto, require or skip (auto)
#   PEAL_RELEASES_URL  the releases' address, for a mirror
#   PEAL_NO_MODIFY_PATH set to 1 to leave your PATH alone
#
# Each release of the command line carries the script it was released with
# (cli.peal.social/install.ps1 redirects to the latest release's). The source:
# https://github.com/peal-social/peal/blob/main/packages/peal-cli/install/install.ps1

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  Set-StrictMode -Version 3.0
  # Windows PowerShell 5.1 on an older .NET offers no TLS 1.2/1.3 by default, which GitHub needs.
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  if ([Enum]::IsDefined([Net.SecurityProtocolType], 'Tls13')) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls13
  }

  $repository = 'peal-social/peal'
  $asset = 'peal-windows-x64.exe'

  $dir = $env:PEAL_INSTALL_DIR
  if (-not $dir) { $dir = Join-Path $env:LOCALAPPDATA 'Programs\peal\bin' }
  $version = "$env:PEAL_VERSION".TrimStart('v')
  $attestation = $env:PEAL_ATTESTATION
  if (-not $attestation) { $attestation = 'auto' }
  $releases = $env:PEAL_RELEASES_URL
  if (-not $releases) { $releases = "https://github.com/$repository/releases" }

  if ($attestation -notin @('auto', 'require', 'skip')) {
    throw "PEAL_ATTESTATION takes auto, require or skip, not $attestation"
  }
  if (-not $version -or $version -eq 'latest') {
    $base = "$releases/latest/download"
  } elseif ($version -match '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$') {
    $base = "$releases/download/peal-cli-v$version"
  } else {
    throw "$version is not a version (x.y.z)"
  }

  # The release has an x64 executable, which Windows on Arm runs emulated.
  $work = Join-Path ([IO.Path]::GetTempPath()) ("peal-install-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    Write-Output "Downloading $asset from $base"
    Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile (Join-Path $work 'SHA256SUMS')
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile (Join-Path $work $asset)

    $expected = @(
      Get-Content (Join-Path $work 'SHA256SUMS') |
        ForEach-Object { $fields = -split $_; if ($fields.Count -eq 2 -and $fields[1].TrimStart('*') -eq $asset) { $fields[0].ToLowerInvariant() } }
    )
    if ($expected.Count -ne 1 -or $expected[0] -notmatch '^[0-9a-f]{64}$') {
      throw "SHA256SUMS has no single checksum for $asset"
    }
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $work $asset)).Hash.ToLowerInvariant()
    if ($actual -ne $expected[0]) {
      throw "The checksum of $asset is $actual, SHA256SUMS says $($expected[0]); nothing was installed"
    }
    Write-Output "Checksum: verified (SHA-256 $actual)."

    if ($attestation -eq 'skip') {
      Write-Output 'Provenance attestation: not checked (PEAL_ATTESTATION=skip).'
    } else {
      # gh writes to stderr, which Windows PowerShell 5.1 turns into an
      # error under 'Stop': run it under 'Continue' and read its exit code.
      $ErrorActionPreference = 'Continue'
      $signedIn = $false
      if (Get-Command gh -ErrorAction SilentlyContinue) { & gh auth status *> $null; $signedIn = $LASTEXITCODE -eq 0 }
      if (-not $signedIn) {
        if ($attestation -eq 'require') { throw 'PEAL_ATTESTATION=require needs the GitHub CLI (gh), signed in' }
        Write-Output 'Provenance attestation: not checked (the GitHub CLI is not installed or not signed in).'
        $ErrorActionPreference = 'Stop'
      } else {
        & gh attestation verify (Join-Path $work $asset) --repo $repository *> $null
        $verified = $LASTEXITCODE -eq 0
        $ErrorActionPreference = 'Stop'
        if (-not $verified) { throw "$asset has no valid provenance attestation from $repository; nothing was installed" }
        Write-Output "Provenance attestation: verified, built by $repository's release workflow."
      }
    }

    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $target = Join-Path $dir 'peal.exe'
    Copy-Item -Force (Join-Path $work $asset) "$target.new"
    Move-Item -Force "$target.new" $target
    # PowerShell on macOS or Linux, where this script's tests also run.
    if ($PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows) { chmod 755 $target }

    $installed = & $target --version
    if ($LASTEXITCODE -ne 0) { throw "$target was installed but does not run on this system" }
    Write-Output "Installed $installed at $target."
  } finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  }

  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @("$userPath" -split ';' | Where-Object { $_ })
  if ($entries -contains $dir) {
    Write-Output "$dir is on your PATH."
  } elseif ($env:PEAL_NO_MODIFY_PATH -eq '1') {
    Write-Output "$dir is not on your PATH (PEAL_NO_MODIFY_PATH=1)."
  } else {
    [Environment]::SetEnvironmentVariable('Path', (@($entries) + $dir) -join ';', 'User')
    $env:Path = "$dir;$env:Path"
    Write-Output "Added $dir to your user PATH: open a new terminal to use it there."
  }
  Write-Output "Run 'peal --help' to start, or read https://docs.peal.social/developers/cli"
}
