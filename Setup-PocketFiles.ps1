# POCKETFILES_SETUP_VERSION=1.4.5
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [ValidateSet('Chrome', 'Edge')]
    [string]$Browser = 'Chrome'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'Continue'
$ProjectRoot = [System.IO.Path]::GetFullPath($PSScriptRoot)
$ManifestPath = Join-Path $ProjectRoot 'manifest.json'
$NativeInstaller = Join-Path $ProjectRoot 'native-host\windows\Install-NativeHost.ps1'
$StartScriptPath = Join-Path $ProjectRoot 'Start.bat'
$HostAssetName = 'PocketFiles.NativeHost-win-x64.zip'
$Repository = 'darshseraphic/Pocketfile'
$SetupVersion = '1.4.5'

function Read-ConsoleInput([string]$Prompt) {
    # Read directly from the interactive console. This avoids host-specific prompt
    # issues when Start.bat launches Windows PowerShell from Explorer.
    if ([Console]::IsInputRedirected) {
        throw 'Setup needs an interactive Command Prompt or PowerShell window. Double-click Start.bat directly; do not run it with redirected input.'
    }
    [Console]::Write($Prompt)
    $line = [Console]::ReadLine()
    if ($null -eq $line) {
        throw 'Console input was closed before setup finished. Reopen Start.bat in a normal interactive console.'
    }
    return $line.Trim()
}

function Write-Step([string]$Message) {
    Write-Host "`n================================================" -ForegroundColor DarkCyan
    Write-Host " $Message" -ForegroundColor Cyan
    Write-Host '================================================' -ForegroundColor DarkCyan
}

function Read-YesNo([string]$Prompt, [bool]$DefaultYes = $false) {
    while ($true) {
        $suffix = if ($DefaultYes) { '[Y/n]' } else { '[y/N]' }
        $answer = Read-ConsoleInput "$Prompt $suffix "
        if ([string]::IsNullOrWhiteSpace($answer)) { return $DefaultYes }
        if ($answer -match '^(?i:y|yes)$') { return $true }
        if ($answer -match '^(?i:n|no)$') { return $false }
        Write-Host 'Please answer Y or N.' -ForegroundColor Yellow
    }
}

function Get-NormalizedPath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { return $null }
    try {
        $expanded = [Environment]::ExpandEnvironmentVariables($Path.Trim().Trim('"'))
        $fullPath = [System.IO.Path]::GetFullPath($expanded)
        if ($fullPath.StartsWith('\\?\')) { $fullPath = $fullPath.Substring(4) }
        $pathRoot = [System.IO.Path]::GetPathRoot($fullPath)
        if ($fullPath.Length -gt $pathRoot.Length) {
            $fullPath = $fullPath.TrimEnd([char[]]@('\', '/'))
        }
        return $fullPath.ToLowerInvariant()
    } catch {
        Write-Verbose "Could not normalize path '$Path': $($_.Exception.Message)"
        return $null
    }
}

function Get-BrowserConfiguration([string]$SelectedBrowser) {
    if ($SelectedBrowser -eq 'Chrome') {
        $userData = Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
        $processName = 'chrome'
        $candidates = @(
            (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
            (Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFilesX86)) 'Google\Chrome\Application\chrome.exe'),
            (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
        )
        $appPathKeys = @(
            'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
            'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
            'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe'
        )
        return [pscustomobject]@{
            Name = 'Google Chrome'
            UserData = $userData
            ProcessName = $processName
            ExecutableCandidates = @($candidates | Where-Object { $_ })
            AppPathKeys = $appPathKeys
            ExtensionsPage = 'chrome://extensions/'
            WingetId = 'Google.Chrome'
            DownloadPage = 'https://www.google.com/chrome/'
        }
    }

    $userData = Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data'
    $processName = 'msedge'
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFilesX86)) 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
    )
    $appPathKeys = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe'
    )
    return [pscustomobject]@{
        Name = 'Microsoft Edge'
        UserData = $userData
        ProcessName = $processName
        ExecutableCandidates = @($candidates | Where-Object { $_ })
        AppPathKeys = $appPathKeys
        ExtensionsPage = 'edge://extensions/'
        WingetId = 'Microsoft.Edge'
        DownloadPage = 'https://www.microsoft.com/edge/download'
    }
}

function Find-BrowserExecutable($Configuration) {
    foreach ($candidate in $Configuration.ExecutableCandidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }

    foreach ($keyPath in $Configuration.AppPathKeys) {
        if (Test-Path -LiteralPath $keyPath) {
            try {
                $registeredPath = [string](Get-Item -LiteralPath $keyPath).GetValue('')
                if ($registeredPath -and (Test-Path -LiteralPath $registeredPath -PathType Leaf)) {
                    return $registeredPath
                }
            } catch {
                Write-Verbose "Could not read browser App Paths entry '$keyPath': $($_.Exception.Message)"
            }
        }
    }

    $commandName = if ($Configuration.ProcessName -eq 'chrome') { 'chrome.exe' } else { 'msedge.exe' }
    $command = Get-Command $commandName -ErrorAction SilentlyContinue
    if ($command -and $command.Source -and (Test-Path -LiteralPath $command.Source -PathType Leaf)) {
        return $command.Source
    }

    return $null
}

function Ensure-BrowserInstalled($Configuration) {
    $executable = Find-BrowserExecutable $Configuration
    $running = @(Get-Process -Name $Configuration.ProcessName -ErrorAction SilentlyContinue)
    $profileExists = Test-Path -LiteralPath $Configuration.UserData -PathType Container
    if ($executable -or $running.Count -gt 0 -or $profileExists) {
        Write-Host "[OK] $($Configuration.Name) detected." -ForegroundColor Green
        Write-Verbose "Browser executable: $executable"
        Write-Verbose "Default user-data directory: $($Configuration.UserData)"
        return
    }

    Write-Warning "$($Configuration.Name) was not found in standard locations."
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) {
        throw "$($Configuration.Name) is not installed and winget is unavailable. Install it from $($Configuration.DownloadPage), then rerun Start.bat."
    }

    if (-not (Read-YesNo "Install $($Configuration.Name) using Windows Package Manager (winget)?")) {
        throw "Install $($Configuration.Name) from $($Configuration.DownloadPage), then rerun Start.bat."
    }

    Write-Step "Installing $($Configuration.Name)"
    Write-Verbose "Running winget install --id $($Configuration.WingetId) --exact --accept-source-agreements --accept-package-agreements"
    & $winget.Source install --id $Configuration.WingetId --exact --accept-source-agreements --accept-package-agreements
    $installExitCode = $LASTEXITCODE
    if ($installExitCode -ne 0) {
        throw "winget could not install $($Configuration.Name) (exit code $installExitCode). Install it manually and rerun Start.bat."
    }

    $executable = Find-BrowserExecutable $Configuration
    if (-not $executable) {
        throw "$($Configuration.Name) installation completed, but its executable could not be located. Open it once, then rerun Start.bat."
    }
    Write-Host "[OK] $($Configuration.Name) installed." -ForegroundColor Green
}

function Test-SetupDependencies($Configuration) {
    Write-Step 'STEP 1/6 - Checking required dependencies'
    Write-Verbose "Operating system: $([Environment]::OSVersion.VersionString)"
    if (-not [Environment]::Is64BitOperatingSystem) {
        throw 'PocketFiles Windows Native Host requires 64-bit Windows.'
    }
    Write-Host '[OK] 64-bit Windows detected.' -ForegroundColor Green

    Write-Verbose "PowerShell version: $($PSVersionTable.PSVersion)"
    if ($PSVersionTable.PSVersion.Major -lt 5 -or ($PSVersionTable.PSVersion.Major -eq 5 -and $PSVersionTable.PSVersion.Minor -lt 1)) {
        throw 'Windows PowerShell 5.1 or later is required. Update Windows PowerShell and rerun Start.bat.'
    }
    Write-Host "[OK] PowerShell $($PSVersionTable.PSVersion) detected." -ForegroundColor Green

    if (-not (Get-Command Expand-Archive -ErrorAction SilentlyContinue)) {
        Write-Verbose 'Expand-Archive is unavailable; using the .NET ZIP extraction API instead.'
        try { Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction Stop }
        catch { throw 'Windows ZIP extraction support is unavailable. Update Windows PowerShell before continuing.' }
    } else {
        Write-Host '[OK] Built-in ZIP extraction is available.' -ForegroundColor Green
    }

    if (-not (Test-Path 'HKCU:\' -PathType Container)) {
        throw 'The current-user Windows Registry provider is unavailable. Native Host registration cannot continue.'
    }
    Write-Host '[OK] Current-user Registry access is available.' -ForegroundColor Green

    # Windows PowerShell 5.1 may default to older TLS settings. Enforce TLS 1.2 for GitHub release downloads.
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Write-Host '[OK] HTTPS downloads configured for TLS 1.2 or newer.' -ForegroundColor Green
    } catch {
        throw "Could not configure secure HTTPS downloads: $($_.Exception.Message)"
    }

    Ensure-BrowserInstalled $Configuration
    Write-Host '[OK] No .NET SDK, .NET runtime, Node.js, Git, or NuGet setup is required for a published release.' -ForegroundColor Green
    Write-Verbose 'The self-contained Native Host is downloaded from the matching GitHub Release; source compilation is reserved for contributors and CI.'
}

function Confirm-DeveloperModeEnabled($Configuration) {
    Write-Step 'STEP 2/6 - Confirm browser Developer mode'
    Write-Host "Open this address manually in $($Configuration.Name):" -ForegroundColor White
    Write-Host "  $($Configuration.ExtensionsPage)" -ForegroundColor Yellow
    Write-Host 'PocketFiles setup will NOT open a browser window automatically.' -ForegroundColor Yellow
    Write-Host 'On the extensions page, switch Developer mode ON (usually in the top-right corner).' -ForegroundColor Gray

    while (-not (Read-YesNo 'Have you enabled Developer mode?')) {
        Write-Host 'Enable Developer mode in the browser first, then answer Y here.' -ForegroundColor Yellow
    }
    Write-Host '[OK] Developer mode confirmed.' -ForegroundColor Green
}

function Confirm-ProjectExtracted {
    Write-Step 'STEP 3/6 - Confirm PocketFiles is extracted'
    Write-Host "PocketFiles folder: $ProjectRoot"
    $requiredFiles = @(
        (Join-Path $ProjectRoot 'manifest.json'),
        (Join-Path $ProjectRoot 'sidepanel.html'),
        (Join-Path $ProjectRoot 'Setup-PocketFiles.ps1'),
        $NativeInstaller
    )

    while ($true) {
        if (-not (Read-YesNo 'Have you extracted/unpacked the complete PocketFiles ZIP into this folder?')) {
            Write-Host 'Extract the downloaded ZIP first:' -ForegroundColor Yellow
            Write-Host '  1. Right-click the PocketFiles ZIP.'
            Write-Host '  2. Choose Extract All.'
            Write-Host '  3. Open the extracted Pocketfile folder.'
            Write-Host '  4. Double-click Start.bat from that extracted folder.'
            throw 'PocketFiles must be extracted to a normal folder before setup can continue.'
        }

        $missing = @($requiredFiles | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Leaf) })
        if ($missing.Count -eq 0) {
            Write-Host '[OK] Complete PocketFiles project files found.' -ForegroundColor Green
            break
        }
        Write-Warning 'The selected folder does not contain all expected PocketFiles files:'
        $missing | ForEach-Object { Write-Host "  Missing: $_" -ForegroundColor Red }
        Write-Host 'Extract the complete release ZIP and run Start.bat from the folder containing manifest.json.' -ForegroundColor Yellow
        throw 'The PocketFiles project folder is incomplete.'
    }

    $tempRoot = Get-NormalizedPath ([System.IO.Path]::GetTempPath())
    $projectPath = Get-NormalizedPath $ProjectRoot
    if ($tempRoot -and $projectPath -and $projectPath.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
        Write-Warning 'PocketFiles appears to be running from a temporary folder. Extract it to a permanent location before loading it unpacked.'
        if (-not (Read-YesNo 'Continue from this temporary location anyway?')) {
            throw 'Move the extracted PocketFiles folder to a permanent location and rerun Start.bat.'
        }
    }
}

function Confirm-LoadUnpacked($Configuration) {
    Write-Step 'STEP 4/6 - Load PocketFiles in the browser'

    # If this exact project folder is already registered, do not ask the user to load it again.
    $existingUserDataPaths = @(Get-BrowserUserDataPaths $Configuration)
    $existingIds = @(Find-PocketFilesExtensionIds -UserDataPaths $existingUserDataPaths -ExpectedPath $ProjectRoot)
    if ($existingIds.Count -gt 0) {
        Write-Host '[OK] PocketFiles is already loaded from this exact project folder.' -ForegroundColor Green
        Write-Host "Detected extension ID: $($existingIds -join ', ')" -ForegroundColor Gray
        return
    }

    Write-Host "Open this address yourself in $($Configuration.Name):" -ForegroundColor White
    Write-Host "  $($Configuration.ExtensionsPage)" -ForegroundColor Yellow
    Write-Host 'PocketFiles will NOT launch Chrome or Edge. Leave this setup window open.' -ForegroundColor Yellow
    Write-Host ''
    Write-Host 'On the extensions page:' -ForegroundColor White
    Write-Host '  1. Enable Developer mode.'
    Write-Host '  2. Click Load unpacked.'
    Write-Host "  3. Select this exact folder: $ProjectRoot"
    Write-Host '  4. Wait for PocketFiles to appear in the extensions list.'
    Write-Host '  5. Return to this setup window.'
    Write-Host ''

    while ($true) {
        $answer = Read-ConsoleInput 'After PocketFiles appears, press ENTER to continue (R = repeat instructions, Q = quit): '
        if ([string]::IsNullOrWhiteSpace($answer) -or $answer -match '^(?i:y|yes)$') {
            Write-Host '[OK] Continuing to Extension ID verification.' -ForegroundColor Green
            return
        }
        if ($answer -match '^(?i:r|repeat)$') {
            Write-Host ''
            Write-Host "Open manually: $($Configuration.ExtensionsPage)" -ForegroundColor Yellow
            Write-Host 'Enable Developer mode, click Load unpacked, and select the folder shown above.' -ForegroundColor Gray
            continue
        }
        if ($answer -match '^(?i:q|quit)$') {
            throw 'Setup cancelled by the user.'
        }
        Write-Host 'Press ENTER when ready, R to repeat the instructions, or Q to quit.' -ForegroundColor Yellow
    }
}

function Get-BrowserUserDataPaths($Configuration) {
    $paths = New-Object 'System.Collections.Generic.List[string]'
    if ($Configuration.UserData) { $paths.Add($Configuration.UserData) }

    # Include custom --user-data-dir locations when the selected browser is already running.
    try {
        $processes = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='$($Configuration.ProcessName).exe'" -ErrorAction Stop)
        foreach ($process in $processes) {
            $commandLine = [string]$process.CommandLine
            if ([string]::IsNullOrWhiteSpace($commandLine)) { continue }
            $match = [regex]::Match($commandLine, '(?i)--user-data-dir(?:=|\s+)(?:"([^"]+)"|''([^'']+)''|([^\s"]+))')
            if ($match.Success) {
                $userDataValue = @($match.Groups[1].Value, $match.Groups[2].Value, $match.Groups[3].Value) |
                    Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
                    Select-Object -First 1
                if ($userDataValue) { $paths.Add([string]$userDataValue) }
            }
        }
    } catch {
        Write-Verbose "Could not inspect running browser command lines for custom profiles: $($_.Exception.Message)"
    }

    return @($paths | Where-Object { $_ } | Select-Object -Unique)
}

function Find-PocketFilesExtensionIds([string[]]$UserDataPaths, [string]$ExpectedPath) {
    $expected = Get-NormalizedPath $ExpectedPath
    if (-not $expected) { return @() }
    $foundIds = New-Object 'System.Collections.Generic.List[string]'

    foreach ($userDataPath in $UserDataPaths) {
        if (-not (Test-Path -LiteralPath $userDataPath -PathType Container)) {
            Write-Verbose "Browser profile directory not present yet: $userDataPath"
            continue
        }

        $profiles = New-Object 'System.Collections.Generic.List[System.IO.DirectoryInfo]'
        $rootPreferences = Join-Path $userDataPath 'Preferences'
        $rootSecurePreferences = Join-Path $userDataPath 'Secure Preferences'
        if ((Test-Path -LiteralPath $rootPreferences -PathType Leaf) -or
            (Test-Path -LiteralPath $rootSecurePreferences -PathType Leaf)) {
            $profiles.Add((Get-Item -LiteralPath $userDataPath))
        }
        foreach ($profile in @(Get-ChildItem -LiteralPath $userDataPath -Directory -ErrorAction SilentlyContinue)) {
            $profiles.Add($profile)
        }

        foreach ($profile in $profiles) {
            # Chromium versions and configurations may persist extension metadata
            # in either Preferences or Secure Preferences. Inspect both without
            # modifying either file; the browser remains the source of truth.
            foreach ($preferencesFile in @('Preferences', 'Secure Preferences')) {
                $preferencesPath = Join-Path $profile.FullName $preferencesFile
                if (-not (Test-Path -LiteralPath $preferencesPath -PathType Leaf)) { continue }
                try {
                    $preferences = Get-Content -LiteralPath $preferencesPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
                    $settings = $preferences.extensions.settings
                    if ($null -eq $settings) { continue }
                    foreach ($entry in $settings.PSObject.Properties) {
                        $extensionPath = Get-NormalizedPath ([string]$entry.Value.path)
                        if ($extensionPath -and $extensionPath -eq $expected -and $entry.Name -match '^[a-p]{32}$') {
                            if (-not $foundIds.Contains($entry.Name)) { $foundIds.Add($entry.Name) }
                            Write-Verbose "Found PocketFiles extension $($entry.Name) in '$preferencesFile' for profile '$($profile.Name)'."
                        }
                    }
                } catch {
                    Write-Verbose "Could not read '$preferencesFile' for browser profile '$($profile.FullName)': $($_.Exception.Message)"
                    continue
                }
            }
        }
    }

    return @($foundIds | Sort-Object -Unique)
}

function Read-VerifiedExtensionId($Configuration) {
    Write-Step 'STEP 5/6 - Enter and verify the PocketFiles Extension ID'
    $userDataPaths = @(Get-BrowserUserDataPaths $Configuration)
    Write-Verbose "Browser profile roots to inspect: $($userDataPaths -join '; ')"

    # Give Chromium a moment to persist the unpacked extension registration.
    $detectedIds = @()
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        $detectedIds = @(Find-PocketFilesExtensionIds -UserDataPaths $userDataPaths -ExpectedPath $ProjectRoot)
        if ($detectedIds.Count -gt 0) { break }
        if ($attempt -lt 4) { Start-Sleep -Milliseconds 500 }
    }

    if ($detectedIds.Count -gt 0) {
        Write-Host "Detected ID for this exact folder: $($detectedIds -join ', ')" -ForegroundColor Green
    } else {
        Write-Warning 'The browser profile did not expose a matching extension entry yet. You can still enter and visually verify the ID shown on the PocketFiles extension card.'
        Write-Host 'The ID is checked for Chromium format. If profile data becomes readable, it is also compared with the exact folder path.' -ForegroundColor Gray
    }

    Write-Host 'Copy the ID shown on the PocketFiles card in the browser extensions page.' -ForegroundColor Gray
    Write-Host 'It must contain exactly 32 characters, using only letters a through p.' -ForegroundColor Gray

    while ($true) {
        $enteredId = (Read-ConsoleInput 'PocketFiles Extension ID: ').ToLowerInvariant()
        if ($enteredId -notmatch '^[a-p]{32}$') {
            Write-Host 'WRONG ID: expected exactly 32 characters using only letters a through p. Try again.' -ForegroundColor Red
            continue
        }

        # Re-read profile files for each attempt, because Chromium may have persisted
        # the extension after the user returned to this setup window.
        $detectedIds = @(Find-PocketFilesExtensionIds -UserDataPaths $userDataPaths -ExpectedPath $ProjectRoot)
        if ($detectedIds -contains $enteredId) {
            Write-Host 'CORRECT ID: it matches PocketFiles loaded from this exact project folder.' -ForegroundColor Green
            return $enteredId
        }

        if ($detectedIds.Count -gt 0) {
            Write-Host 'WRONG ID: this ID does not match PocketFiles loaded from the selected folder.' -ForegroundColor Red
            Write-Host "Correct ID detected: $($detectedIds -join ', ')" -ForegroundColor Yellow
            Write-Host 'Enter the correct Extension ID again.' -ForegroundColor Yellow
            continue
        }

        Write-Host 'AUTOMATIC PROFILE CHECK UNAVAILABLE: the browser did not expose the extension record.' -ForegroundColor Yellow
        Write-Host 'Compare the ID you entered with the 32-character ID shown on the PocketFiles card.' -ForegroundColor Gray
        if (Read-YesNo "Is '$enteredId' exactly the ID shown on your PocketFiles card?" $false) {
            Write-Warning 'Proceeding with the manually confirmed ID. The format is valid, but the browser profile could not be independently checked.'
            return $enteredId
        }
        Write-Host 'ID not confirmed. Enter the Extension ID again.' -ForegroundColor Yellow
    }
}

function Test-TrustedNativeHostSignature([string]$Path, [string]$Source) {
    try {
        $signature = Get-AuthenticodeSignature -FilePath $Path -ErrorAction Stop
    } catch {
        Write-Warning "Ignoring $Source because its Authenticode signature could not be checked: $($_.Exception.Message)"
        return $false
    }

    if ($signature.Status -eq 'Valid') {
        $expectedThumbprint = [string]$script:ExpectedPublisherThumbprint
        $actualThumbprint = [string]$signature.SignerCertificate.Thumbprint
        if ($expectedThumbprint -and $actualThumbprint -and
            [string]::Equals($actualThumbprint, $expectedThumbprint, [StringComparison]::OrdinalIgnoreCase)) {
            Write-Host ("[OK] Trusted Authenticode signature verified for {0}: {1}" -f $Source, $signature.SignerCertificate.Subject) -ForegroundColor Green
            return $true
        }

        Write-Warning ("Ignoring {0}; it is signed by a different publisher certificate than the verified PocketFiles setup script." -f $Source)
        return $false
    }

    Write-Warning ("Ignoring {0}; Authenticode status is '{1}'. PocketFiles will not install an unsigned or untrusted Native Host." -f $Source, $signature.Status)
    return $false
}

function Get-OfficialNativeHost([string]$Version) {
    # Local prebuilt files are only a cache. They must pass the same Windows
    # trust verification as release downloads; a local unsigned build is never
    # accepted as a way around release signing.
    $localCandidates = New-Object System.Collections.Generic.List[string]
    $localPrebuilt = Join-Path $ProjectRoot 'native-host\windows\prebuilt\PocketFiles.NativeHost.exe'
    if (Test-Path -LiteralPath $localPrebuilt -PathType Leaf) {
        $localCandidates.Add($localPrebuilt)
    }

    # Retain compatibility with an existing install folder that may contain a
    # previously downloaded version. Select the newest candidate only after its
    # signature is checked; unsigned and invalid files are skipped.
    if ($Version -eq '1.4.5') {
        $bundledReleaseRoot = Join-Path $ProjectRoot 'native-host\windows\publish\releases'
        if (Test-Path -LiteralPath $bundledReleaseRoot -PathType Container) {
            $releaseCandidates = @(Get-ChildItem -LiteralPath $bundledReleaseRoot -Filter 'PocketFiles.NativeHost.exe' -File -Recurse -ErrorAction SilentlyContinue |
                Sort-Object LastWriteTime -Descending)
            foreach ($candidate in $releaseCandidates) { $localCandidates.Add($candidate.FullName) }
        }

        $bundledPublishHost = Join-Path $ProjectRoot 'native-host\windows\publish\PocketFiles.NativeHost.exe'
        if (Test-Path -LiteralPath $bundledPublishHost -PathType Leaf) {
            $localCandidates.Add($bundledPublishHost)
        }
    }

    foreach ($candidatePath in $localCandidates) {
        if (Test-TrustedNativeHostSignature -Path $candidatePath -Source 'local Native Host') {
            Write-Host 'Using the trusted local Native Host.' -ForegroundColor Green
            return $candidatePath
        }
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
        Write-Verbose "Release URL: $releaseBase/$HostAssetName"
        Write-Verbose 'Downloading the executable archive and SHA-256 checksum over HTTPS.'
        $headers = @{ 'User-Agent' = 'PocketFiles-Setup'; 'Accept' = 'application/octet-stream' }
        Invoke-WebRequest -Uri "$releaseBase/$HostAssetName" -OutFile $zipPath -Headers $headers -UseBasicParsing
        Invoke-WebRequest -Uri "$releaseBase/$HostAssetName.sha256" -OutFile $checksumPath -Headers $headers -UseBasicParsing

        $checksumText = (Get-Content -LiteralPath $checksumPath -Raw).Trim()
        $expectedHash = ($checksumText -split '\s+')[0].ToUpperInvariant()
        if ($expectedHash -notmatch '^[A-F0-9]{64}$') { throw 'The release checksum file is malformed.' }
        $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($actualHash -ne $expectedHash) { throw 'The downloaded Native Host failed SHA-256 verification.' }
        Write-Host '[OK] SHA-256 checksum verified.' -ForegroundColor Green

        if (Get-Command Expand-Archive -ErrorAction SilentlyContinue) {
            Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force
        } else {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $extractPath)
        }
        $hostFile = Get-ChildItem -LiteralPath $extractPath -Filter 'PocketFiles.NativeHost.exe' -File -Recurse | Select-Object -First 1
        if (-not $hostFile) { throw 'The downloaded release archive does not contain PocketFiles.NativeHost.exe.' }

        if (-not (Test-TrustedNativeHostSignature -Path $hostFile.FullName -Source 'downloaded Native Host')) {
            throw 'Setup refused to install the Native Host because it is unsigned, untrusted, or signed by a different publisher than the setup script. Download a correctly signed release from the official PocketFiles GitHub Releases page.'
        }
        return $hostFile.FullName
    } catch {
        if (Test-Path -LiteralPath $temporaryRoot) { Remove-Item -LiteralPath $temporaryRoot -Recurse -Force -ErrorAction SilentlyContinue }
        throw
    }
}

try {
    Write-Host ''
    Write-Host '================================================' -ForegroundColor Cyan
    Write-Host '           POCKETFILES 1.4.5 WINDOWS SETUP' -ForegroundColor Cyan
    Write-Host '================================================' -ForegroundColor Cyan
    Write-Host "Project folder: $ProjectRoot"
    Write-Host "Setup script: $PSCommandPath"
    Write-Host "Setup script version: $SetupVersion"
    Write-Host 'Setup is interactive and verbose. It will not open Chrome or Edge automatically.' -ForegroundColor Gray

    # The release pipeline signs this canonical installer. Refuse to run a
    # modified, unsigned, or untrusted copy before it touches browser profiles,
    # downloads executable code, or writes Native Messaging registration.
    $setupSignature = Get-AuthenticodeSignature -FilePath $PSCommandPath -ErrorAction Stop
    if ($setupSignature.Status -ne 'Valid') {
        throw ("Setup-PocketFiles.ps1 is not signed by a Windows-trusted publisher (status: {0}). Download the signed PocketFiles release; unsigned or modified setup scripts are not supported." -f $setupSignature.Status)
    }
    $script:ExpectedPublisherThumbprint = [string]$setupSignature.SignerCertificate.Thumbprint
    if ([string]::IsNullOrWhiteSpace($script:ExpectedPublisherThumbprint)) { throw 'The setup script signature did not contain a publisher certificate thumbprint.' }
    Write-Host ("[OK] Setup script signature verified: {0}" -f $setupSignature.SignerCertificate.Subject) -ForegroundColor Green

    if (-not [Environment]::Is64BitOperatingSystem) { throw 'PocketFiles native mode requires 64-bit Windows.' }
    if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) { throw 'manifest.json was not found. Extract the complete PocketFiles release ZIP and run Start.bat from its root folder.' }
    if (-not (Test-Path -LiteralPath $NativeInstaller -PathType Leaf)) { throw 'The Windows Native Host installer is missing from this PocketFiles package.' }
    if (-not (Test-Path -LiteralPath $StartScriptPath -PathType Leaf)) { throw 'Start.bat is missing from this PocketFiles package.' }
    $startScriptText = Get-Content -LiteralPath $StartScriptPath -Raw
    if ($startScriptText -notmatch 'POCKETFILES 1\.4\.5 - GUIDED SETUP') { throw 'STALE START.BAT: this setup script requires the matching PocketFiles 1.4.5 Start.bat. Replace Start.bat and Setup-PocketFiles.ps1 together, then run Start.bat again.' }

    $appManifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
    $version = [string]$appManifest.version
    if ([string]::IsNullOrWhiteSpace($version)) { throw 'Could not read the PocketFiles version from manifest.json.' }
    if ($version -ne $SetupVersion) { throw "STALE OR MIXED FILES: this Setup-PocketFiles.ps1 is version $SetupVersion but manifest.json is version $version. Extract the complete 1.4.5 ZIP and replace Start.bat and Setup-PocketFiles.ps1 in the same folder." }
    Write-Host "PocketFiles version: $version" -ForegroundColor Gray

    $browserConfig = Get-BrowserConfiguration $Browser
    Test-SetupDependencies $browserConfig
    Confirm-DeveloperModeEnabled $browserConfig
    Confirm-ProjectExtracted
    Confirm-LoadUnpacked $browserConfig
    $extensionId = Read-VerifiedExtensionId $browserConfig

    Write-Step 'STEP 6/6 - Download, verify, and install the Native Host'
    $prebuiltHost = $null
    $temporaryDownloadRoot = $null
    try {
        $prebuiltHost = Get-OfficialNativeHost -Version $version
        if ($prebuiltHost -like (Join-Path ([System.IO.Path]::GetTempPath()) 'PocketFiles.Setup.*')) {
            $temporaryDownloadRoot = Split-Path -Parent (Split-Path -Parent $prebuiltHost)
        }

        Write-Verbose "Calling native installer for browser '$Browser' and verified extension ID '$extensionId'."
        & $NativeInstaller -ExtensionId $extensionId -Browser $Browser -PrebuiltHostPath $prebuiltHost
    } finally {
        if ($temporaryDownloadRoot -and (Test-Path -LiteralPath $temporaryDownloadRoot)) {
            Remove-Item -LiteralPath $temporaryDownloadRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    Write-Host ''
    Write-Host '================================================' -ForegroundColor Green
    Write-Host '       POCKETFILES SETUP COMPLETED' -ForegroundColor Green
    Write-Host '================================================' -ForegroundColor Green
    Write-Host "Browser: $Browser"
    Write-Host "Verified extension ID: $extensionId"
    Write-Host 'Native Host installed and registered for your Windows user.' -ForegroundColor Green
    Write-Host "Now return to $($browserConfig.ExtensionsPage) and click Reload on PocketFiles." -ForegroundColor Gray
    Write-Host 'Then open PocketFiles and choose Connect folder.' -ForegroundColor Gray
    Write-Host 'No .NET SDK, .NET runtime, Node.js, Git, or NuGet installation was needed.' -ForegroundColor Green
} catch {
    Write-Host ''
    Write-Host ('SETUP FAILED: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
