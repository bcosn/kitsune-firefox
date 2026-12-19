# Run from the unpacked Windows x64 release bundle.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot 'SHA256SUMS.txt'
if (!(Test-Path -LiteralPath $manifest)) { throw 'Extract the whole Windows package first.' }
$files = @{}
foreach ($line in [IO.File]::ReadAllLines($manifest)) {
    if ($line -notmatch '^([a-fA-F0-9]{64})  ([a-zA-Z0-9_.-]+)$') { throw 'Invalid file list' }
    $hash = $Matches[1]
    $name = $Matches[2]
    $file = Join-Path $PSScriptRoot $name
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $hash) {throw "File mismatch: $name"}
    $files[$name] = $file
}
foreach ($name in @('firefox-codex.exe','install-host.ps1','install-codex.ps1')) {
    if (!$files.ContainsKey($name)) { throw "No checksum for $name" }
}
$addons = @($files.Keys | Where-Object { $_ -match '^Firefox-Control-\d+\.\d+\.\d+\.zip$' })
if ($addons.Count -ne 1) { throw 'Expected one Firefox extension package.' }
& $files['install-host.ps1']
& $files['install-codex.ps1']
$folder = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl\desktop'
$extension = Join-Path $folder $addons[0]
if ($files[$addons[0]] -ne $extension) {
    Copy-Item -LiteralPath $files[$addons[0]] -Destination $extension -Force
}
Write-Output "In your usual Firefox, open about:debugging#/runtime/this-firefox"
Write-Output "Choose Load Temporary Add-on and select $extension"
Write-Output "Restart the Codex client once. This unsigned add-on must be loaded again after Firefox restarts."
