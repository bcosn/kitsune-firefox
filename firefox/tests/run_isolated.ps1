# Register the 0.12 host only for this test run. Never run an installer, update
# Codex or change any pre-existing Mozilla native host. Use an empty test root.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$TestRoot,
    [Parameter(Mandatory=$true)][string]$Binary,
    [Parameter(Mandatory=$true)][string]$Python,
    [string[]]$Cases=@()
)
$ErrorActionPreference='Stop'
$version='0.12.0'
$name='io.github.bcosn.firefox_control_v3'
$previous='io.github.bcosn.firefox_control_v2'
$target=[IO.Path]::GetFullPath($TestRoot)
$legacy=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl'
if(!$target.EndsWith('\test-host-0.12.0') -or $target.StartsWith($legacy,[StringComparison]::OrdinalIgnoreCase)){
    throw 'Specify an isolated test-host-0.12.0 directory outside the installed desktop host.'
}
$binaryPath=(Resolve-Path -LiteralPath $Binary).ProviderPath
if($binaryPath.StartsWith($legacy,[StringComparison]::OrdinalIgnoreCase)){throw 'Use the test build only'}
$pythonPath=(Resolve-Path -LiteralPath $Python).ProviderPath
$provider=@{Namespace='root/default';ClassName='StdRegProv'}
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$parent="$sid\Software\Mozilla\NativeMessagingHosts"
$hive=[uint32]2147483651
$key=@{hDefKey=$hive;sSubKeyName="$parent\$name"}
$value=@{hDefKey=$hive;sSubKeyName="$parent\$name";sValueName=''}
$old=@{hDefKey=$hive;sSubKeyName="$parent\$previous";sValueName=''}
function Read-PreviousHost {
    $r=Invoke-CimMethod @provider -MethodName GetStringValue -Arguments $old
    $legacyExe=Join-Path $legacy 'desktop\firefox-codex.exe'
    $hash=if(Test-Path -LiteralPath $legacyExe){(Get-FileHash -LiteralPath $legacyExe).Hash}else{'absent'}
    return "$($r.ReturnValue)|$($r.sValue)|$hash"
}
$before=Read-PreviousHost
$keys=Invoke-CimMethod @provider -MethodName EnumKey -Arguments @{hDefKey=$hive;sSubKeyName=$parent}
if($keys.ReturnValue -ne 0 -or $keys.sNames -contains $name -or (Test-Path -LiteralPath "HKCU:\Software\Mozilla\NativeMessagingHosts\$name")){
    throw 'An existing host or an unavailable registry prevents isolated testing. No changes.'
}
if(!(Test-Path -LiteralPath $target)){New-Item -ItemType Directory -Path $target | Out-Null}
if((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected test root'}
$run=Join-Path $target ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
$exe=Join-Path $run 'firefox-codex.exe'
Copy-Item -LiteralPath $binaryPath -Destination $exe
if((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath $binaryPath).Hash){throw 'Binary mismatch'}
$manifest=Join-Path $run "$name.json"
$info=[ordered]@{name=$name;description='Temporary isolated test 0.12.0';path=$exe;type='stdio';allowed_extensions=@('kitsune-firefox@bcosn.github.io')}
[IO.File]::WriteAllText($manifest,($info|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
$originalHost=$env:BCOSN_HOST
$originalID=$env:BCOSN_FIREFOX_TEST_ID
$created=$false
try{
    $env:BCOSN_HOST=$exe
    $env:BCOSN_FIREFOX_TEST_ID=[guid]::NewGuid().ToString('N')
    $status=& $exe --status | ConvertFrom-Json
    if($status.clientVersion -ne $version -or $status.channel -ne 'isolated_test' -or $status.connected){throw 'Invalid test build'}
    if((Invoke-CimMethod @provider -MethodName CreateKey -Arguments $key).ReturnValue -ne 0){throw 'Cannot register temporary host'}
    $created=$true
    $write=$value.Clone()
    $write.sValue=$manifest
    if((Invoke-CimMethod @provider -MethodName SetStringValue -Arguments $write).ReturnValue -ne 0){throw 'Cannot point test registration at fixture'}
    if((Invoke-CimMethod @provider -MethodName GetStringValue -Arguments $value).sValue -ne $manifest){throw 'Incorrect test host'}
    if((Read-PreviousHost) -ne $before){throw 'Existing host changed externally'}
    & $pythonPath (Join-Path $PSScriptRoot 'firefox_smoke.py') @Cases
    if($LASTEXITCODE -ne 0){throw 'Browser tests failed.'}
} finally {
    $env:BCOSN_HOST=$originalHost
    $env:BCOSN_FIREFOX_TEST_ID=$originalID
    if($created){
        $now=Invoke-CimMethod @provider -MethodName GetStringValue -Arguments $value
        if($now.sValue -ne $manifest){throw 'Temporary host changed externally. Left untouched.'}
        if((Invoke-CimMethod @provider -MethodName DeleteKey -Arguments $key).ReturnValue -ne 0){throw 'Temporary host cleanup failed.'}
        $verify=Invoke-CimMethod @provider -MethodName EnumKey -Arguments @{hDefKey=$hive;sSubKeyName=$parent}
        if($verify.ReturnValue -ne 0 -or $verify.sNames -contains $name){throw 'Temporary host registration still present.'}
        Write-Output 'Temporary 0.12.0 host registration removed.'
    }
    if((Read-PreviousHost) -ne $before){throw 'Existing host changed during the test'}
    Write-Output 'Existing host registration and binary unchanged.'
}
