# Windows PowerShell 5.1 or later. Only the managed Firefox block is replaced.
[CmdletBinding(DefaultParameterSetName='Desktop')]
param(
    [Parameter(ParameterSetName='CustomPaths',Mandatory=$true)]
    [string]$HostDirectory,
    [Parameter(ParameterSetName='CustomPaths',Mandatory=$true)]
    [string]$ConfigDirectory
)
$ErrorActionPreference='Stop'
if($PSCmdlet.ParameterSetName -eq 'CustomPaths'){
    $base=(Resolve-Path -LiteralPath $HostDirectory).ProviderPath
    $homeDir=(Resolve-Path -LiteralPath $ConfigDirectory).ProviderPath
}else{
    $base=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl\desktop\0.12.0'
    $homeDir=if ($env:CODEX_HOME){$env:CODEX_HOME}else{Join-Path $env:USERPROFILE '.codex'}
}
$exe=Join-Path $base 'firefox-codex.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Run install-host.ps1 first.'}
$file=Join-Path $homeDir 'config.toml'
if(!(Test-Path -LiteralPath $file -PathType Leaf)){throw 'Start local Codex once before setup.'}
$utf=[System.Text.UTF8Encoding]::new($false,$true)
$bytes=[IO.File]::ReadAllBytes($file)
$text=$utf.GetString($bytes)
$pattern='(?ms)^\[mcp_servers\.firefox\][ \t]*\r?\n(?:(?!^\[).)*(?:^\[mcp_servers\.firefox\.env\][ \t]*\r?\n(?:(?!^\[).)*)?'
$matchesFound=[regex]::Matches($text,$pattern)
$command=ConvertTo-Json -InputObject $exe -Compress
$tools=@('browser_tabs','browser_snapshot','browser_find','browser_navigate','browser_navigate_back','browser_wait_for','browser_click','browser_type','browser_fill_form','browser_press_key','browser_select_option','browser_hover','browser_take_screenshot','browser_handle_dialog','browser_resume','browser_ask_user','firefox_start','firefox_status','browser_scroll','browser_history')
$tools+=@('browser_open_tabs','browser_read_tabs','browser_context')
$enabled=ConvertTo-Json -InputObject $tools -Compress
$new="[mcp_servers.firefox]"+[char]10+"command = $command"+[char]10+'args = ["--mcp"]'+[char]10+"enabled_tools = $enabled"+[char]10+"tool_timeout_sec = 135"+[char]10+[char]10
if($matchesFound.Count -eq 0){
    if($text -match 'mcp_servers\.firefox'){throw 'Unrecognized Firefox MCP configuration. No changes.'}
    $updated=$text.TrimEnd([char]10,[char]13)+[char]10+[char]10+$new
} elseif($matchesFound.Count -eq 1){
    $block=$matchesFound[0]
    if ($block.Value.Replace("`r",'').Trim() -ceq $new.Trim()){Write-Output 'Rust MCP already configured.';return}
    $legacyExe=ConvertTo-Json -InputObject (Join-Path $env:LOCALAPPDATA 'Bcosn\FirefoxControl\firefox-codex.exe') -Compress
    $desktop=Split-Path $base -Parent
    $previousExe=ConvertTo-Json -InputObject (Join-Path $desktop 'firefox-codex.exe') -Compress
    $previous=$new.Replace($command,$previousExe).Replace($enabled,(ConvertTo-Json -InputObject ($tools[0..19]) -Compress))
    $priorExe=ConvertTo-Json -InputObject (Join-Path (Split-Path $desktop -Parent) 'firefox-codex.exe') -Compress
    $priorEnabled=ConvertTo-Json -InputObject ($tools[0..17]) -Compress
    $prior=$new.Replace($command,$priorExe).Replace($enabled,$priorEnabled)
    $normalized=$block.Value.Replace("`r",'').Trim()
    if($normalized -ne $previous.Trim() -and $normalized -ne $prior.Trim() -and $normalized -ne $new.Replace($command,$legacyExe).Trim() -and (!$block.Value.Contains('FirefoxMCP\\Scripts\\python.exe') -or !$block.Value.Contains('FirefoxMCP\\firefox_local.py') -or !$block.Value.Contains('KITSUNE_USER_TABS') -or
        ($block.Value -split '\r?\n' | Where-Object { $_ -and $_ -notmatch '^(?:\[mcp_servers\.firefox(?:\.env)?\]|(?:command|args|enabled_tools|KITSUNE_SCRIPTING|KITSUNE_ASK_BEFORE_ACT|KITSUNE_USER_TABS|KITSUNE_BRIDGE_IDLE_TIMEOUT) = .*)$' }))){
        throw 'Existing Firefox entry is not a recognized managed launcher. Left unchanged.'
    }
    $backup=Join-Path $base 'previous-firefox-mcp.toml'
    if((Test-Path -LiteralPath $backup) -and [IO.File]::ReadAllText($backup) -cne $block.Value -and
       [IO.File]::ReadAllText($backup).Replace("`r",'').Trim() -ceq $normalized) {
        $backup=Join-Path $base 'previous-firefox-mcp-exact.toml'
    }
    if(!(Test-Path -LiteralPath $backup)){[IO.File]::WriteAllText($backup,$block.Value,$utf)}
    if([IO.File]::ReadAllText($backup) -cne $block.Value){throw 'Different backup exists. No changes.'}
    $updated=$text.Substring(0,$block.Index)+$new+$text.Substring($block.Index+$block.Length)
} else{throw 'Multiple Firefox configurations. No changes.'}
$previous=@(Get-ChildItem -LiteralPath $homeDir -File -Filter 'firefox-mcp-*.tmp' | Where-Object {
    $_.Name -match '^firefox-mcp-[0-9a-f]{32}\.tmp$' -and !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
    $utf.GetString([IO.File]::ReadAllBytes($_.FullName)) -ceq $updated
})
if($previous.Count -eq 1){$staging=$previous[0].FullName}
else{
    $staging=Join-Path $homeDir ('firefox-mcp-'+[guid]::NewGuid().ToString('N')+'.tmp')
    [IO.File]::WriteAllText($staging,$updated,$utf)
}
if ($utf.GetString([IO.File]::ReadAllBytes($file)) -cne $text){throw 'Configuration changed concurrently.'}
[IO.File]::Replace($staging,$file,[System.Management.Automation.Language.NullString]::Value)
Write-Output 'Rust MCP configuration installed. Start a new Codex session after restarting the client.'
