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
$PublishRoot = Join-Path $PSScriptRoot 'publish'
$ReleasesRoot = Join-Path $PublishRoot 'releases'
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

# Never publish over publish\PocketFiles.NativeHost.exe. Chrome may still have
# that executable running as a Native Messaging process, which locks the file.
# Each installation gets an immutable, unique release directory instead.
$releaseToken = [guid]::NewGuid().ToString('N').Substring(0, 8)
$ReleaseId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $releaseToken
$ReleasePath = Join-Path $ReleasesRoot $ReleaseId
$HostExecutable = Join-Path $ReleasePath 'PocketFiles.NativeHost.exe'

Write-Host 'Building the PocketFiles Windows Native Host...' -ForegroundColor Cyan
Write-Host 'Using a versioned release directory so an already-running host is not overwritten.' -ForegroundColor DarkGray
New-Item -ItemType Directory -Path $ReleasePath -Force | Out-Null

& dotnet publish $ProjectPath -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $ReleasePath
$publishExitCode = $LASTEXITCODE
if ($publishExitCode -ne 0 -or -not (Test-Path -LiteralPath $HostExecutable -PathType Leaf)) {
    throw 'The native host build failed. The existing registered host was left unchanged. Review the .NET output above.'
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

# Write the new manifest beside the current one, then replace it only after
# the new executable has been built successfully.
$ManifestTempPath = Join-Path $PSScriptRoot ("pocketfiles-native-host.json.{0}.tmp" -f $PID)
try {
    [System.IO.File]::WriteAllText($ManifestTempPath, $json, $utf8NoBom)
    Move-Item -LiteralPath $ManifestTempPath -Destination $ManifestPath -Force
}
finally {
    if (Test-Path -LiteralPath $ManifestTempPath) {
        Remove-Item -LiteralPath $ManifestTempPath -Force -ErrorAction SilentlyContinue
    }
}

if ($Browser -eq 'Chrome') {
    $registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\' + $HostName
} else {
    $registryPath = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\' + $HostName
}
New-Item -Path $registryPath -Force | Out-Null
Set-Item -Path $registryPath -Value $ManifestPath

# Keep the newest two releases and any release whose executable is still
# running. If process paths cannot be inspected, skip cleanup entirely.
function Remove-StaleNativeHostReleases {
    param(
        [Parameter(Mandatory = $true)][string]$ReleasesDirectory,
        [Parameter(Mandatory = $true)][string]$CurrentReleaseDirectory
    )

    if (-not (Test-Path -LiteralPath $ReleasesDirectory -PathType Container)) {
        return
    }

    $releaseDirectories = @(Get-ChildItem -LiteralPath $ReleasesDirectory -Directory -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending)
    $keepRecentPaths = @($releaseDirectories | Select-Object -First 2 | ForEach-Object { $_.FullName })
    $activeExecutablePaths = @()
    $couldNotInspectProcess = $false

    $runningHosts = @(Get-Process -Name 'PocketFiles.NativeHost' -ErrorAction SilentlyContinue)
    foreach ($runningHost in $runningHosts) {
        try {
            $executablePath = $runningHost.Path
            if ([string]::IsNullOrWhiteSpace($executablePath)) {
                $executablePath = $runningHost.MainModule.FileName
            }
            if (-not [string]::IsNullOrWhiteSpace($executablePath)) {
                $activeExecutablePaths += [System.IO.Path]::GetFullPath($executablePath)
            } else {
                $couldNotInspectProcess = $true
            }
        } catch {
            $couldNotInspectProcess = $true
        }
    }

    if ($couldNotInspectProcess) {
        Write-Host 'Skipped old-release cleanup because a running native host could not be inspected.' -ForegroundColor Yellow
        return
    }

    foreach ($releaseDirectory in $releaseDirectories) {
        $fullReleasePath = [System.IO.Path]::GetFullPath($releaseDirectory.FullName)
        if ($fullReleasePath -eq [System.IO.Path]::GetFullPath($CurrentReleaseDirectory)) {
            continue
        }
        if ($keepRecentPaths -contains $releaseDirectory.FullName) {
            continue
        }

        $releasePrefix = $fullReleasePath.TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
        $isRunning = $false
        foreach ($activePath in $activeExecutablePaths) {
            if ($activePath.StartsWith($releasePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                $isRunning = $true
                break
            }
        }
        if ($isRunning) {
            continue
        }

        try {
            Remove-Item -LiteralPath $releaseDirectory.FullName -Recurse -Force -ErrorAction Stop
        } catch {
            Write-Host ("Could not remove old release '{0}'; it will be left in place. {1}" -f $releaseDirectory.Name, $_.Exception.Message) -ForegroundColor Yellow
        }
    }
}

Remove-StaleNativeHostReleases -ReleasesDirectory $ReleasesRoot -CurrentReleaseDirectory $ReleasePath

Write-Host ''
Write-Host 'PocketFiles Windows Native Host installed.' -ForegroundColor Green
Write-Host "Browser: $Browser"
Write-Host "Host executable: $HostExecutable"
Write-Host "Host manifest: $ManifestPath"
Write-Host 'Previous versions are kept while running and are not overwritten.'
Write-Host 'Reload PocketFiles from the browser extensions page.'
