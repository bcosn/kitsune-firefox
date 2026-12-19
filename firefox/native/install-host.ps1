[CmdletBinding()]
param([string]$Binary=(Join-Path $PSScriptRoot 'firefox-codex.exe'))
$ErrorActionPreference='Stop'
$hostName='io.github.bcosn.firefox_control_v3'
$root=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl\desktop\0.12.0'
$destination=Join-Path $root 'firefox-codex.exe'
$manifest=Join-Path $root "$hostName.json"
$key="HKCU:\Software\Mozilla\NativeMessagingHosts\$hostName"
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$provider=@{Namespace='root/default';ClassName='StdRegProv'}
$fields=@{hDefKey=[uint32]2147483651;sSubKeyName="$sid\Software\Mozilla\NativeMessagingHosts\$hostName"}
$value=@{hDefKey=$fields.hDefKey;sSubKeyName=$fields.sSubKeyName;sValueName=''}
$real=Invoke-CimMethod @provider -MethodName GetStringValue -Arguments $value
if($real.ReturnValue -notin @(0,2) -or ($real.sValue -and $real.sValue -ne $manifest)){
    throw 'Native host registration unavailable or already points to another app.'
}
if(!(Test-Path -LiteralPath $Binary -PathType Leaf)){ throw "Missing Rust executable: $Binary" }
if(Test-Path -LiteralPath $key){
    $registered=(Get-Item -LiteralPath $key).GetValue('')
    if($registered -and $registered -ne $manifest -and $registered -ne (Join-Path $env:LOCALAPPDATA "Bcosn\FirefoxControl\$hostName.json")){ throw 'A different native host is already registered.' }
}
if(!(Test-Path -LiteralPath $root)){ New-Item -ItemType Directory -Path $root -Force | Out-Null }
if((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected install directory.'}
$expected=(Get-FileHash -LiteralPath $Binary).Hash
if(Test-Path -LiteralPath $destination){
    $current=(Get-FileHash -LiteralPath $destination).Hash
    if($expected -ne $current){
        if(!(Test-Path -LiteralPath $manifest)){throw 'An unknown file is in the install directory.'}
        Copy-Item -LiteralPath $destination -Destination (Join-Path $root "previous-$current.exe")
    }
}
if(!(Test-Path -LiteralPath $destination) -or (Get-FileHash -LiteralPath $destination).Hash -ne $expected){
    Copy-Item -LiteralPath $Binary -Destination $destination
}
if((Get-FileHash -LiteralPath $destination).Hash -ne $expected){throw 'Executable verification failed.'}
$info=[ordered]@{ name=$hostName; description='Bcosn Tab Control for Firefox'; path=$destination; type='stdio'; allowed_extensions=@('kitsune-firefox@bcosn.github.io') }
[IO.File]::WriteAllText($manifest,($info | ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
# Verify the actual user registration independently of any MSIX redirected registry view.
if($real.sValue -ne $manifest){
    if((Invoke-CimMethod @provider -MethodName CreateKey -Arguments $fields).ReturnValue -ne 0){throw 'Registration unavailable.'}
    $write=$value.Clone()
    $write.sValue=$manifest
    if((Invoke-CimMethod @provider -MethodName SetStringValue -Arguments $write).ReturnValue -ne 0){throw 'Registration failed.'}
}
if((Invoke-CimMethod @provider -MethodName GetStringValue -Arguments $value).sValue -ne $manifest){throw 'Native host registration failed.'}
if((Test-Path -LiteralPath $key) -and ((Get-Item -LiteralPath $key).GetValue('') -ne $manifest)){
    Set-Item -LiteralPath $key -Value $manifest
}
Write-Output "Verified native host $destination"
