[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$ExtensionId,

    [Parameter(Mandatory = $false)]
    [ValidateSet('Chrome', 'Edge')]
    [string]$Browser,

    # Internal integration-test mode. It still builds, writes, and verifies a
    # real Native Messaging manifest, but registers only under a unique HKCU
    # test key and writes artifacts under the user's temporary directory.
    [Parameter(Mandatory = $false)]
    [switch]$TestMode,

    [Parameter(Mandatory = $false)]
    [string]$TestRunId,

    [Parameter(Mandatory = $false)]
    [string]$PrebuiltHostPath,

    [Parameter(Mandatory = $false)]
    [switch]$BuildFromSource
)

$ErrorActionPreference = 'Stop'
$HostName = 'com.pocketfiles.native'
$ProjectPath = Join-Path $PSScriptRoot 'PocketFiles.NativeHost.csproj'

if ($TestMode) {
    if (-not $TestRunId) { $TestRunId = [guid]::NewGuid().ToString('N') }
    if ($TestRunId -notmatch '^[a-f0-9]{32}$') {
        throw 'TestRunId must be a 32-character hexadecimal GUID without separators.'
    }
    $TestRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('PocketFiles.NativeHost.InstallTest.' + $TestRunId)
    $PublishRoot = Join-Path $TestRoot 'publish'
    $ManifestPath = Join-Path $TestRoot 'pocketfiles-native-host.json'
    $BackupManifestPath = Join-Path $TestRoot ('.pocketfiles-native-host.' + [guid]::NewGuid().ToString('N') + '.bak')
} else {
    $TestRoot = $null
    $PublishRoot = Join-Path $PSScriptRoot 'publish'
    $ManifestPath = Join-Path $PSScriptRoot 'pocketfiles-native-host.json'
    $BackupManifestPath = Join-Path $PSScriptRoot ('.pocketfiles-native-host.' + [guid]::NewGuid().ToString('N') + '.bak')
}
$ReleasesRoot = Join-Path $PublishRoot 'releases'

if (-not (Test-Path -LiteralPath $ProjectPath -PathType Leaf)) { throw "Native host project file was not found: $ProjectPath" }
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

# Normal user installs pass a precompiled executable downloaded from the
# versioned GitHub Release. Source builds are retained for contributors and the
# isolated Windows CI test harness, but are no longer required for installation.
if ($PrebuiltHostPath -and $BuildFromSource) {
    throw 'Choose either -PrebuiltHostPath or -BuildFromSource, not both.'
}
if (-not $PrebuiltHostPath -and -not $BuildFromSource -and -not $TestMode) {
    throw 'A precompiled host is required for normal installation. Run Start.bat, or use -BuildFromSource for development.'
}
if ($PrebuiltHostPath -and -not (Test-Path -LiteralPath $PrebuiltHostPath -PathType Leaf)) {
    throw "Precompiled Native Host executable was not found: $PrebuiltHostPath"
}

# Never publish over publish\PocketFiles.NativeHost.exe. Chrome may still have
# that executable running as a Native Messaging process, which locks the file.
# Each installation gets an immutable, unique release directory instead.
$releaseToken = [guid]::NewGuid().ToString('N').Substring(0, 8)
$ReleaseId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + $releaseToken
$ReleasePath = Join-Path $ReleasesRoot $ReleaseId
$HostExecutable = Join-Path $ReleasePath 'PocketFiles.NativeHost.exe'

New-Item -ItemType Directory -Path $ReleasePath -Force | Out-Null
if ($PrebuiltHostPath) {
    Write-Host 'Installing the verified precompiled PocketFiles Windows Native Host...' -ForegroundColor Cyan
    Copy-Item -LiteralPath $PrebuiltHostPath -Destination $HostExecutable -Force
} else {
    $dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
    if (-not $dotnet) {
        throw '.NET 10 SDK is required only for source builds. Run Start.bat to install the precompiled release host, or install the SDK for development.'
    }
    $sdkList = & dotnet --list-sdks
    if ($LASTEXITCODE -ne 0 -or -not ($sdkList | Where-Object { $_ -match '^10\.' })) {
        throw '.NET 10 SDK was not found. Install .NET 10 SDK or use Start.bat with a published precompiled host.'
    }

    Write-Host 'Building the PocketFiles Windows Native Host from source...' -ForegroundColor Cyan
    & dotnet publish $ProjectPath -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o $ReleasePath
    $publishExitCode = $LASTEXITCODE
    if ($publishExitCode -ne 0 -or -not (Test-Path -LiteralPath $HostExecutable -PathType Leaf)) {
        throw 'The native host build failed. The existing registered host was left unchanged. Review the .NET output above.'
    }
}
if (-not (Test-Path -LiteralPath $HostExecutable -PathType Leaf)) {
    throw 'The native host executable was not created. The existing registered host was left unchanged.'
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
$manifestDirectory = Split-Path -Parent $ManifestPath
$ManifestTempPath = Join-Path $manifestDirectory ("pocketfiles-native-host.json.{0}.tmp" -f $PID)
$hadPreviousManifest = Test-Path -LiteralPath $ManifestPath -PathType Leaf
if ($hadPreviousManifest) { Copy-Item -LiteralPath $ManifestPath -Destination $BackupManifestPath -Force }
if ($TestMode) {
    $registryRelativePath = 'Software\PocketFiles\InstallerTests\' + $TestRunId + '\' + $Browser + '\NativeMessagingHosts\' + $HostName
    $registryPath = 'HKCU:\' + $registryRelativePath
} elseif ($Browser -eq 'Chrome') {
    $registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\' + $HostName
    $registryRelativePath = 'Software\Google\Chrome\NativeMessagingHosts\' + $HostName
} else {
    $registryPath = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\' + $HostName
    $registryRelativePath = 'Software\Microsoft\Edge\NativeMessagingHosts\' + $HostName
}
$registryBase = [Microsoft.Win32.Registry]::CurrentUser
$existingRegistryKey = $registryBase.OpenSubKey($registryRelativePath, $false)
$hadPreviousRegistryKey = $null -ne $existingRegistryKey
$previousRegistryManifest = if ($hadPreviousRegistryKey) { $existingRegistryKey.GetValue('') } else { $null }
if ($existingRegistryKey) { $existingRegistryKey.Dispose() }

try {
    [System.IO.File]::WriteAllText($ManifestTempPath, $json, $utf8NoBom)
    Move-Item -LiteralPath $ManifestTempPath -Destination $ManifestPath -Force

    New-Item -Path $registryPath -Force | Out-Null
    Set-Item -Path $registryPath -Value $ManifestPath

    $registeredManifest = (Get-Item -LiteralPath $registryPath).GetValue('')
    if (-not (Test-Path -LiteralPath $registeredManifest -PathType Leaf)) {
        throw 'Native Messaging registry verification failed: registered manifest does not exist.'
    }
    $verifiedManifest = Get-Content -LiteralPath $registeredManifest -Raw | ConvertFrom-Json
    if ($verifiedManifest.name -ne $HostName -or $verifiedManifest.path -ne $HostExecutable -or -not (Test-Path -LiteralPath $verifiedManifest.path -PathType Leaf)) {
        throw 'Native Messaging manifest verification failed.'
    }
}
catch {
    if ($hadPreviousManifest -and (Test-Path -LiteralPath $BackupManifestPath -PathType Leaf)) {
        Copy-Item -LiteralPath $BackupManifestPath -Destination $ManifestPath -Force
    } elseif (-not $hadPreviousManifest -and (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
        Remove-Item -LiteralPath $ManifestPath -Force -ErrorAction SilentlyContinue
    }

    # Roll the registry mapping back as well. A failed update must not leave
    # Chrome/Edge pointing at a manifest that was removed or restored.
    try {
        if ($hadPreviousRegistryKey) {
            $restoreKey = $registryBase.CreateSubKey($registryRelativePath)
            if ($null -ne $previousRegistryManifest) {
                $restoreKey.SetValue('', [string]$previousRegistryManifest, [Microsoft.Win32.RegistryValueKind]::String)
            } else {
                $restoreKey.DeleteValue('', $false)
            }
            $restoreKey.Dispose()
        } else {
            Remove-Item -LiteralPath $registryPath -Recurse -Force -ErrorAction SilentlyContinue
        }
    } catch {
        Write-Warning ("Could not fully restore the previous Native Messaging registry mapping: {0}" -f $_.Exception.Message)
    }
    throw
}
finally {
    if (Test-Path -LiteralPath $ManifestTempPath) { Remove-Item -LiteralPath $ManifestTempPath -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $BackupManifestPath) { Remove-Item -LiteralPath $BackupManifestPath -Force -ErrorAction SilentlyContinue }
}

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
if ($TestMode) {
    # Stable machine-readable markers are consumed by the native integration test.
    Write-Output "POCKETFILES_TEST_REGISTRY_PATH=$registryPath"
    Write-Output "POCKETFILES_TEST_MANIFEST_PATH=$ManifestPath"
    Write-Output "POCKETFILES_TEST_EXECUTABLE_PATH=$HostExecutable"
    Write-Output "POCKETFILES_TEST_ROOT=$TestRoot"
    Write-Host 'Test mode used an isolated per-run registry key; Chrome and Edge registrations were not modified.' -ForegroundColor Yellow
} else {
    Write-Host 'Reload PocketFiles from the browser extensions page.'
}
