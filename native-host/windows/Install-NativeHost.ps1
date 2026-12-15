[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$ExtensionId,

    [Parameter(Mandatory = $false)]
    [ValidateSet('Chrome', 'Edge')]
    [string]$Browser
)

$ErrorActionPreference = 'Stop'
$HostName = 'com.pocketfiles.native'
$ProjectPath = Join-Path $PSScriptRoot 'PocketFiles.NativeHost.csproj'
$PublishPath = Join-Path $PSScriptRoot 'publish'
$HostExecutable = Join-Path $PublishPath 'PocketFiles.NativeHost.exe'
$ManifestPath = Join-Path $PSScriptRoot 'pocketfiles-native-host.json'

if (-not $ExtensionId) {
    $ExtensionId = Read-Host 'Enter the PocketFiles extension ID (32 characters a-p)'
}
if ($ExtensionId -notmatch '^[a-p]{32}$') {
    throw 'The extension ID must be 32 characters containing only letters a through p.'
}
if (-not $Browser) {
    $Browser = Read-Host 'Browser (Chrome or Edge)'
}
if ($Browser -notin @('Chrome', 'Edge')) {
    throw 'Choose Chrome or Edge.'
}

$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $dotnet) {
    throw '.NET 10 SDK is required to build the PocketFiles native host. Install it from https://dotnet.microsoft.com/download/dotnet/10.0 and run this installer again.'
}
$sdkList = & dotnet --list-sdks
if ($LASTEXITCODE -ne 0 -or -not ($sdkList | Where-Object { $_ -match '^10\.' })) {
    throw '.NET 10 SDK was not found. Install the .NET 10 SDK and run this installer again.'
}

Write-Host 'Building the PocketFiles Windows Native Host...' -ForegroundColor Cyan
New-Item -ItemType Directory -Path $PublishPath -Force | Out-Null
& dotnet publish $ProjectPath -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $PublishPath
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $HostExecutable)) {
    throw 'The native host build failed. Review the .NET output above.'
}

$hostManifest = [ordered]@{
    name = $HostName
    description = 'PocketFiles Windows filesystem bridge'
    path = $HostExecutable
    type = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$json = $hostManifest | ConvertTo-Json -Depth 5
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText($ManifestPath, $json, $utf8NoBom)

if ($Browser -eq 'Chrome') {
    $registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\' + $HostName
} else {
    $registryPath = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\' + $HostName
}
New-Item -Path $registryPath -Force | Out-Null
Set-Item -Path $registryPath -Value $ManifestPath

Write-Host ''
Write-Host 'PocketFiles Windows Native Host installed.' -ForegroundColor Green
Write-Host "Browser: $Browser"
Write-Host "Host executable: $HostExecutable"
Write-Host "Host manifest: $ManifestPath"
Write-Host 'Reload PocketFiles from the browser extensions page.'
