[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [ValidateSet('Chrome', 'Edge')]
    [string]$Browser
)

$ErrorActionPreference = 'Stop'
$HostName = 'com.pocketfiles.native'
if (-not $Browser) { $Browser = Read-Host 'Browser (Chrome or Edge)' }

if ($Browser -eq 'Chrome') {
    $registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\' + $HostName
} elseif ($Browser -eq 'Edge') {
    $registryPath = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\' + $HostName
} else {
    throw 'Choose Chrome or Edge.'
}

if (Test-Path $registryPath) {
    Remove-Item -Path $registryPath -Recurse -Force
    Write-Host 'PocketFiles Windows Native Host registration removed.' -ForegroundColor Green
} else {
    Write-Host 'No PocketFiles Native Host registration was found.'
}

Write-Host 'The saved approved-folder list under %LOCALAPPDATA%\PocketFiles was left in place.'
Write-Host 'Delete that folder manually only if you also want to remove saved folder registrations.'
