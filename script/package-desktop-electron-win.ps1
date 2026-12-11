param(
  [string] $WorkingDirectory = (Join-Path $PSScriptRoot "..\packages\desktop"),
  [switch] $SkipCliBuild,
  [switch] $External,
  [switch] $RaitecCustomer
)

$ErrorActionPreference = "Stop"

function Invoke-Bun {
  param(
    [Parameter(Mandatory = $true)]
    [string[]] $Arguments
  )

  & bunx --bun bun@1.4.4 --bun run @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Bun 1.4.4 exited with status $LASTEXITCODE" }
}

$desktopDirectory = (Resolve-Path $WorkingDirectory).Path
if (-not (Test-Path (Join-Path $desktopDirectory "electron-builder.config.ts") -PathType Leaf)) {
  throw "No buildable desktop package found: $desktopDirectory"
}

$desktopPackage = Get-Content (Join-Path $desktopDirectory "package.json") -Raw | ConvertFrom-Json
$originalOpenCodeVersion = $env:OPENCODE_VERSION
$originalOpenCodeCliDist = $env:OPENCODE_CLI_DIST
$originalOpenCodeTarget = $env:OPENCODE_TARGET
$originalOutputDirectory = $env:OPENCODE_ELECTRON_OUTPUT_DIR
$originalExternalBuild = $env:OPENCODE_EXTERNAL_BUILD
$originalRaitecBuild = $env:OPENCODE_RAITEC_CUSTOMER_BUILD
$originalChannel = $env:OPENCODE_CHANNEL
$externalBuild = $External -or $originalExternalBuild -eq "1"
$raitecBuild = $RaitecCustomer -or $originalRaitecBuild -eq "1"
if ($externalBuild -and $raitecBuild) { throw "Choose one customer build profile" }
$customerBuild = $externalBuild -or $raitecBuild
if ($customerBuild -and ($SkipCliBuild -or $originalOpenCodeCliDist)) {
  throw "Build the customer CLI together with the desktop. Unset OPENCODE_CLI_DIST and omit -SkipCliBuild."
}
$outputDirectory = if ([string]::IsNullOrWhiteSpace($originalOutputDirectory)) {
  Join-Path $desktopDirectory $(if ($raitecBuild) { "dist-raitec-customer" } elseif ($externalBuild) { "dist-external" } else { "dist" })
} elseif ([IO.Path]::IsPathRooted($originalOutputDirectory.Trim())) {
  [IO.Path]::GetFullPath($originalOutputDirectory.Trim())
} else {
  [IO.Path]::GetFullPath((Join-Path $desktopDirectory $originalOutputDirectory.Trim()))
}
$openCodeVersionWasSetByScript = $false
$openCodeCliDistWasSetByScript = $false
if (-not $originalOpenCodeVersion) {
  $env:OPENCODE_VERSION = $desktopPackage.version
  $openCodeVersionWasSetByScript = $true
}

Push-Location $desktopDirectory
try {
  # The packager and changelog copy must use the same directory, resolved before either build runs.
  $env:OPENCODE_ELECTRON_OUTPUT_DIR = $outputDirectory
  if ($externalBuild) { $env:OPENCODE_EXTERNAL_BUILD = "1" }
  if ($raitecBuild) { $env:OPENCODE_RAITEC_CUSTOMER_BUILD = "1" }
  if ($customerBuild) { $env:OPENCODE_CHANNEL = "prod" }
  if ($SkipCliBuild -and -not $env:OPENCODE_CLI_DIST) {
    throw "-SkipCliBuild requires OPENCODE_CLI_DIST to point to an existing CLI distribution"
  }

  if (-not $SkipCliBuild -and -not $env:OPENCODE_CLI_DIST) {
    $packagesDirectory = (Resolve-Path (Join-Path $desktopDirectory "..")).Path
    $cliDistribution = Join-Path $packagesDirectory $(if ($raitecBuild) { "cli/.cache/raitec-customer-desktop" } elseif ($externalBuild) { "cli/.cache/external-desktop" } else { "cli/.cache/local-desktop" })
    $env:OPENCODE_TARGET = "windows-x64-baseline"
    Invoke-Bun @(
      "../cli/script/build.ts",
      "--skip-install",
      "--outdir=$cliDistribution"
    )
    $env:OPENCODE_CLI_DIST = $cliDistribution
    $openCodeCliDistWasSetByScript = $true
  }

  $cliExecutable = Join-Path $env:OPENCODE_CLI_DIST "cli-windows-x64-baseline/bin/opencode.exe"
  $cliManifest = Join-Path $env:OPENCODE_CLI_DIST "cli-windows-x64-baseline/package.json"
  if (-not (Test-Path $cliExecutable -PathType Leaf) -or -not (Test-Path $cliManifest -PathType Leaf)) {
    throw "OPENCODE_CLI_DIST does not contain the Windows x64 baseline CLI"
  }

  $cliPackage = Get-Content $cliManifest -Raw | ConvertFrom-Json
  if ($cliPackage.version -ne $env:OPENCODE_VERSION) {
    throw "Bundled CLI version $($cliPackage.version) does not match desktop version $env:OPENCODE_VERSION"
  }

  $env:OPENCODE_TARGET = "windows-x64"
  Invoke-Bun @("build")
  # package:win explicitly loads electron-builder.config.ts, which reads version/output from the environment.
  Invoke-Bun @("package:win")

  $installer = if ($raitecBuild) { "opencode-raitec-customer-win-x64.exe" } elseif ($externalBuild) { "opencode-external-win-x64.exe" } else { "opencode-desktop-win-x64.exe" }
  if (-not (Test-Path -LiteralPath (Join-Path $outputDirectory $installer) -PathType Leaf)) {
    throw "The configured Windows installer was not produced in $outputDirectory. Check the loaded electron-builder configuration."
  }
  $changelog = if ($raitecBuild) { "resources/CHANGELOG-raitec-customer.md" } elseif ($externalBuild) { "resources/CHANGELOG-external.md" } else { "../../CHANGELOG.md" }
  Copy-Item -LiteralPath (Join-Path $desktopDirectory $changelog) -Destination (Join-Path $outputDirectory "changelog.md") -Force
  $archivePath = Join-Path $outputDirectory ((Split-Path -Path $outputDirectory -Leaf) + '.zip')
  Invoke-Bun @('script/package-corporate-release.ts', '--assets', $outputDirectory, '--output', $archivePath)

  Write-Host "Packaged Windows desktop output in $outputDirectory"
}
finally {
  Pop-Location
  [Environment]::SetEnvironmentVariable("OPENCODE_RAITEC_CUSTOMER_BUILD", $originalRaitecBuild, "Process")
  [Environment]::SetEnvironmentVariable("OPENCODE_EXTERNAL_BUILD", $originalExternalBuild, "Process")
  [Environment]::SetEnvironmentVariable("OPENCODE_CHANNEL", $originalChannel, "Process")
  [Environment]::SetEnvironmentVariable("OPENCODE_TARGET", $originalOpenCodeTarget, "Process")
  [Environment]::SetEnvironmentVariable("OPENCODE_ELECTRON_OUTPUT_DIR", $originalOutputDirectory, "Process")
  if ($openCodeVersionWasSetByScript) {
    [Environment]::SetEnvironmentVariable("OPENCODE_VERSION", $originalOpenCodeVersion, "Process")
  }
  if ($openCodeCliDistWasSetByScript) {
    [Environment]::SetEnvironmentVariable("OPENCODE_CLI_DIST", $originalOpenCodeCliDist, "Process")
  }
}
