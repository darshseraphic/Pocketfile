[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [ValidateSet('Chrome', 'Edge')]
    [string]$Browser = 'Chrome'
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = $PSScriptRoot
$ManifestPath = Join-Path $ProjectRoot 'manifest.json'
$NativeInstaller = Join-Path $ProjectRoot 'native-host\windows\Install-NativeHost.ps1'
$HostAssetName = 'PocketFiles.NativeHost-win-x64.zip'
$Repository = 'darshseraphic/Pocketfile'

function Write-Step([string]$Message) {
    Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Get-NormalizedPath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { return $null }
    try {
        $expanded = [Environment]::ExpandEnvironmentVariables($Path)
        $fullPath = [System.IO.Path]::GetFullPath($expanded)
        $pathRoot = [System.IO.Path]::GetPathRoot($fullPath)
        if ($fullPath.Length -gt $pathRoot.Length) {
            $fullPath = $fullPath.TrimEnd([char[]]@('\', '/'))
        }
        return $fullPath.ToLowerInvariant()
    } catch {
        return $null
    }
}

function Get-BrowserConfiguration([string]$SelectedBrowser) {
    if ($SelectedBrowser -eq 'Chrome') {
        $userData = Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
        $candidates = @(
            (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
            (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
        )
        return [pscustomobject]@{ UserData = $userData; Executable = ($candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1); ExtensionsPage = 'chrome://extensions/' }
    }

    $userData = Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data'
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
    )
    return [pscustomobject]@{ UserData = $userData; Executable = ($candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1); ExtensionsPage = 'edge://extensions/' }
}

function Find-PocketFilesExtensionId([string]$UserDataPath, [string]$ExpectedPath) {
    $expected = Get-NormalizedPath $ExpectedPath
    if (-not $expected -or -not (Test-Path -LiteralPath $UserDataPath -PathType Container)) { return $null }

    $profiles = @(Get-ChildItem -LiteralPath $UserDataPath -Directory -ErrorAction SilentlyContinue)
    foreach ($profile in $profiles) {
        $preferencesPath = Join-Path $profile.FullName 'Preferences'
        if (-not (Test-Path -LiteralPath $preferencesPath -PathType Leaf)) { continue }
        try {
            $preferences = Get-Content -LiteralPath $preferencesPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
            $settings = $preferences.extensions.settings
            if ($null -eq $settings) { continue }
            foreach ($entry in $settings.PSObject.Properties) {
                $extensionPath = Get-NormalizedPath ([string]$entry.Value.path)
                if ($extensionPath -and $extensionPath -eq $expected -and $entry.Name -match '^[a-p]{32}$') {
                    return $entry.Name
                }
            }
        } catch {
            # Browser profiles may be locked while the browser is running. Try other profiles.
            continue
        }
    }
    return $null
}

function Get-OfficialNativeHost([string]$Version) {
    $localPrebuilt = Join-Path $ProjectRoot 'native-host\windows\prebuilt\PocketFiles.NativeHost.exe'
    if (Test-Path -LiteralPath $localPrebuilt -PathType Leaf) {
        Write-Host 'Using the bundled precompiled Native Host.' -ForegroundColor Green
        return $localPrebuilt
    }

    $releaseTag = "v$Version"
    $releaseBase = "https://github.com/$Repository/releases/download/$releaseTag"
    $temporaryRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('PocketFiles.Setup.' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $temporaryRoot -Force | Out-Null
    $zipPath = Join-Path $temporaryRoot $HostAssetName
    $checksumPath = "$zipPath.sha256"
    $extractPath = Join-Path $temporaryRoot 'extracted'

    try {
        Write-Step "Downloading the precompiled Windows Native Host ($releaseTag)"
        $headers = @{ 'User-Agent' = 'PocketFiles-Setup'; 'Accept' = 'application/octet-stream' }
        Invoke-WebRequest -Uri "$releaseBase/$HostAssetName" -OutFile $zipPath -Headers $headers -UseBasicParsing
        Invoke-WebRequest -Uri "$releaseBase/$HostAssetName.sha256" -OutFile $checksumPath -Headers $headers -UseBasicParsing

        $checksumText = (Get-Content -LiteralPath $checksumPath -Raw).Trim()
        $expectedHash = ($checksumText -split '\s+')[0].ToUpperInvariant()
        if ($expectedHash -notmatch '^[A-F0-9]{64}$') { throw 'The release checksum file is malformed.' }
        $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($actualHash -ne $expectedHash) { throw 'The downloaded Native Host failed SHA-256 verification.' }

        Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force
        $hostFile = Get-ChildItem -LiteralPath $extractPath -Filter 'PocketFiles.NativeHost.exe' -File -Recurse | Select-Object -First 1
        if (-not $hostFile) { throw 'The downloaded release archive does not contain PocketFiles.NativeHost.exe.' }

        $signature = Get-AuthenticodeSignature -FilePath $hostFile.FullName
        if ($signature.Status -eq 'Valid') {
            Write-Host ("Verified Windows code signature: {0}" -f $signature.SignerCertificate.Subject) -ForegroundColor Green
        } elseif ($signature.Status -eq 'NotSigned') {
            Write-Warning 'This release binary is not Authenticode-signed. Its SHA-256 checksum passed, but Windows cannot independently verify the publisher identity.'
            $unsignedChoice = Read-Host 'Continue with this checksum-verified but unsigned binary? (Y/N)'
            if ($unsignedChoice -notmatch '^(Y|YES)$') {
                throw 'Setup cancelled because the Native Host release is unsigned.'
            }
        } else {
            throw ("The Native Host executable has an invalid or untrusted Authenticode signature ({0}). Installation was stopped." -f $signature.Status)
        }
        return $hostFile.FullName
    } catch {
        if (Test-Path -LiteralPath $temporaryRoot) { Remove-Item -LiteralPath $temporaryRoot -Recurse -Force -ErrorAction SilentlyContinue }
        throw
    }
}

function Test-DotNet10Available {
    $dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
    if (-not $dotnet) { return $false }
    $sdkList = & dotnet --list-sdks 2>$null
    return ($LASTEXITCODE -eq 0 -and [bool]($sdkList | Where-Object { $_ -match '^10\.' }))
}

try {
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'PocketFiles native mode requires 64-bit Windows.' }
    if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) { throw 'manifest.json was not found. Extract the complete PocketFiles release ZIP before running setup.' }
    if (-not (Test-Path -LiteralPath $NativeInstaller -PathType Leaf)) { throw 'The Windows Native Host installer is missing from this PocketFiles package.' }

    $appManifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
    $version = [string]$appManifest.version
    if ([string]::IsNullOrWhiteSpace($version)) { throw 'Could not read the PocketFiles version from manifest.json.' }

    $browserConfig = Get-BrowserConfiguration $Browser
    if (-not $browserConfig.Executable) {
        throw "$Browser was not found in its standard installation locations. Install the browser or choose the other browser."
    }

    Write-Host ''
    Write-Host '==============================================' -ForegroundColor Cyan
    Write-Host "       POCKETFILES $version - SETUP" -ForegroundColor Cyan
    Write-Host '==============================================' -ForegroundColor Cyan
    Write-Host "Browser: $Browser"
    Write-Host "Project: $ProjectRoot"

    Write-Step 'Checking whether PocketFiles is already loaded in this browser'
    $extensionId = Find-PocketFilesExtensionId -UserDataPath $browserConfig.UserData -ExpectedPath $ProjectRoot

    if (-not $extensionId) {
        Write-Host 'PocketFiles is not registered in the selected browser profile yet.' -ForegroundColor Yellow
        Write-Host 'The browser requires one user-confirmed Load unpacked action for a locally distributed extension.' -ForegroundColor Yellow
        Write-Host ''
        Write-Host 'In the browser page that is opening:' -ForegroundColor White
        Write-Host '  1. Enable Developer mode.'
        Write-Host '  2. Click Load unpacked.'
        Write-Host "  3. Select this folder: $ProjectRoot"
        Write-Host '  4. Return here. The setup script will detect the extension ID automatically.'
        Start-Process -FilePath $browserConfig.Executable -ArgumentList $browserConfig.ExtensionsPage
        [void](Read-Host 'Press Enter after PocketFiles appears on the extensions page')

        for ($attempt = 0; $attempt -lt 90; $attempt++) {
            $extensionId = Find-PocketFilesExtensionId -UserDataPath $browserConfig.UserData -ExpectedPath $ProjectRoot
            if ($extensionId) { break }
            Start-Sleep -Seconds 2
        }
    }

    $extensionIdDetectedAutomatically = [bool]$extensionId
    if (-not $extensionId) {
        Write-Warning 'Automatic extension-ID detection did not find this project path in the browser profile.'
        $extensionId = Read-Host 'Enter the PocketFiles extension ID shown on the browser extensions page (fallback only)'
    }
    if ($extensionId -notmatch '^[a-p]{32}$') { throw 'A valid 32-character Chromium extension ID could not be detected or supplied.' }
    Write-Host "PocketFiles extension detected: $extensionId" -ForegroundColor Green

    $prebuiltHost = $null
    $temporaryDownloadRoot = $null
    $buildFromSource = $false
    try {
        try {
            $prebuiltHost = Get-OfficialNativeHost -Version $version
            if ($prebuiltHost -like (Join-Path ([System.IO.Path]::GetTempPath()) 'PocketFiles.Setup.*')) {
                $temporaryDownloadRoot = Split-Path -Parent (Split-Path -Parent $prebuiltHost)
                # The exe is inside <temp>\extracted\...; retain the temp directory until copied by the installer.
            }
        } catch {
            Write-Warning $_.Exception.Message
            if (Test-DotNet10Available) {
                $choice = Read-Host 'The prebuilt release asset is unavailable. Build from source using the installed .NET 10 SDK? (Y/N)'
                if ($choice -match '^(Y|YES)$') { $buildFromSource = $true }
                else { throw 'Setup cancelled. The precompiled release asset is not available yet.' }
            } else {
                throw 'The precompiled release asset for this version is not available. Normal users do not need the .NET SDK; please use a published Windows release. Developers may build from source after installing the .NET 10 SDK.'
            }
        }

        Write-Step 'Registering the precompiled Windows Native Host'
        if ($buildFromSource) {
            & $NativeInstaller -ExtensionId $extensionId -Browser $Browser -BuildFromSource
        } else {
            & $NativeInstaller -ExtensionId $extensionId -Browser $Browser -PrebuiltHostPath $prebuiltHost
        }
    } finally {
        if ($temporaryDownloadRoot -and (Test-Path -LiteralPath $temporaryDownloadRoot)) {
            Remove-Item -LiteralPath $temporaryDownloadRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    Write-Host ''
    Write-Host 'PocketFiles setup completed.' -ForegroundColor Green
    Write-Host "Reload PocketFiles in $Browser at $($browserConfig.ExtensionsPage) and open the side panel."
    Write-Host 'The precompiled release installation did not require a local .NET SDK.' -ForegroundColor Green
    if ($extensionIdDetectedAutomatically) { Write-Host 'The extension ID was detected automatically.' -ForegroundColor Green }
} catch {
    Write-Host ''
    Write-Host ('SETUP FAILED: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
