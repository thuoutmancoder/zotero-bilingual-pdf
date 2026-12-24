param(
    [Parameter(Mandatory=$true)][ValidatePattern('^run-[a-zA-Z0-9_-]+$')][string]$Name,
    [string]$ZoteroPath = 'C:\Program Files\Zotero\zotero.exe'
)
$ErrorActionPreference = "Stop"
$qa = (Resolve-Path -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) '.qa')).Path
$root = (Resolve-Path -LiteralPath (Join-Path $qa $Name)).Path
if ([IO.Directory]::GetParent($root).FullName -ne $qa) { throw 'Unexpected test directory' }
$profileDir = Join-Path $root 'profile'
$dataDir = Join-Path $root 'data'
if (!(Test-Path -LiteralPath (Join-Path $profileDir 'user.js')) -or !(Test-Path -LiteralPath (Join-Path $root 'source.pdf'))) { throw 'Incomplete test profile' }
foreach ($folder in @($qa, $root, $profileDir, $dataDir)) {
    $item = Get-Item -LiteralPath $folder -Force
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected test directory or link'
    }
}
if (!(Test-Path -LiteralPath $ZoteroPath -PathType Leaf)) { throw 'Pass the installed Zotero executable using -ZoteroPath' }
$priorTemp = $env:TEMP
$priorTmp = $env:TMP
$priorLocalAppData = $env:LOCALAPPDATA
try {
    $env:TEMP = (New-Item -ItemType Directory -Force -Path (Join-Path $root 'tmp')).FullName
    $env:TMP = $env:TEMP
    $env:LOCALAPPDATA = (New-Item -ItemType Directory -Force -Path (Join-Path $root 'cache')).FullName
    $arguments = @('-headless','-no-remote','-profile',('"' + $profileDir + '"'),'-datadir',('"' + $dataDir + '"'))
    $run = Start-Process -FilePath $ZoteroPath -WindowStyle Hidden -ArgumentList $arguments -PassThru
    $run.Id
} finally {
    $env:LOCALAPPDATA = $priorLocalAppData
    $env:TEMP = $priorTemp
    $env:TMP = $priorTmp
}
