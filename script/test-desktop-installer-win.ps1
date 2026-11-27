param(
  [Parameter(Mandatory)] [string] $Installer,
  [ValidateSet('OpenCode', 'OpenCode Beta')] [string] $ProductName = 'OpenCode'
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Run the full installer smoke test on a disposable GitHub-hosted Windows runner.'
}

$installerPath = (Resolve-Path -LiteralPath $Installer).Path
$destination = 'C:\Entwicklung\OpenCode'
if (Test-Path -LiteralPath $destination) { throw "Existing installation at $destination" }

function Invoke-Installer([string[]] $Arguments) {
  $process = Start-Process -FilePath $installerPath -ArgumentList $Arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(300000)) {
    Stop-Process -Id $process.Id -Force
    throw "Installer timed out: $Arguments"
  }
  if ($process.ExitCode -ne 0) { throw "Installer exited $($process.ExitCode): $Arguments" }
}

$beforePath = [Environment]::GetEnvironmentVariable('Path', 'User')
Invoke-Installer @('/S')
$cli = Join-Path $destination 'resources\opencode-cli.exe'
foreach ($file in @("$ProductName.exe", 'resources\app.asar', 'resources\opencode-cli.exe', "Uninstall $ProductName.exe")) {
  if (-not (Test-Path -LiteralPath (Join-Path $destination $file) -PathType Leaf)) { throw "Missing install file: $file" }
}
$version = ((& $cli --version | Select-Object -Last 1) -replace '^opencode v', '').Trim()
if ($LASTEXITCODE -ne 0 -or $version -ne (Get-Content packages/desktop/package.json -Raw | ConvertFrom-Json).version) {
  throw "Unexpected bundled CLI version: $version"
}
if ([Environment]::GetEnvironmentVariable('Path', 'User') -ne $beforePath) { throw 'Installer changed the user PATH' }

Invoke-Installer @('--stage')
$staged = @(Get-ChildItem -LiteralPath 'C:\Entwicklung' -Directory -Filter 'OpenCode.update-*')
if ($staged.Count -ne 1 -or -not (Test-Path -LiteralPath (Join-Path $staged[0].FullName "$ProductName.exe"))) {
  throw 'Installer did not stage a complete update'
}
Set-Content -LiteralPath (Join-Path $staged[0].FullName 'staged-smoke.txt') -Value 'staged'
Invoke-Installer @('/S', '--updated')
if (-not (Test-Path -LiteralPath (Join-Path $destination 'staged-smoke.txt'))) {
  throw 'Installer extracted a fresh copy instead of activating the staged update'
}
if (@(Get-ChildItem -LiteralPath 'C:\Entwicklung' -Directory -Filter 'OpenCode.update-*').Count) {
  throw 'Installer left a staged directory behind'
}
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) { throw 'Updated CLI is missing' }
