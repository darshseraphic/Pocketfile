[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$nativeRoot = Join-Path $projectRoot 'native-host\windows'
$installerPath = Join-Path $nativeRoot 'Install-NativeHost.ps1'
$setupPath = Join-Path $projectRoot 'Setup-PocketFiles.ps1'
$uninstallerPath = Join-Path $nativeRoot 'Uninstall-NativeHost.ps1'
$projectFile = Join-Path $nativeRoot 'PocketFiles.NativeHost.csproj'
$testRunId = [guid]::NewGuid().ToString('N')
$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('PocketFiles.NativeHost.InstallTest.' + $testRunId)
$testRegistryPath = 'HKCU:\Software\PocketFiles\InstallerTests\' + $testRunId + '\Chrome\NativeMessagingHosts\com.pocketfiles.native'
$testRegistryRelativePath = 'Software\PocketFiles\InstallerTests\' + $testRunId + '\Chrome\NativeMessagingHosts\com.pocketfiles.native'
$productionRegistryRelativePath = 'Software\Google\Chrome\NativeMessagingHosts\com.pocketfiles.native'
$validExtensionId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
$powerShellCommand = Get-Command 'powershell.exe' -ErrorAction SilentlyContinue
if (-not $powerShellCommand) {
    $powerShellCommand = Get-Command 'pwsh.exe' -ErrorAction SilentlyContinue
}
if (-not $powerShellCommand) {
    throw 'Windows PowerShell 5.1 or PowerShell 7 is required for native installer tests.'
}

$powerShellExecutable = if ($powerShellCommand.Path) { $powerShellCommand.Path } else { $powerShellCommand.Source }

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) { throw $Message }
}

function Assert-PowerShellParses {
    param([string]$Path)
    $tokens = $null
    $parseErrors = $null
    [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$parseErrors) | Out-Null
    if ($parseErrors.Count -gt 0) {
        $details = ($parseErrors | ForEach-Object { $_.Message }) -join '; '
        throw "PowerShell parse failed for '$Path': $details"
    }
    Write-Host "PASS PowerShell syntax: $([System.IO.Path]::GetFileName($Path))" -ForegroundColor Green
}

function Invoke-IsolatedInstaller {
    param([string[]]$InstallerArguments)
    $arguments = @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installerPath) + $InstallerArguments
    $output = & $powerShellExecutable @arguments 2>&1
    $exitCode = $LASTEXITCODE
    return [pscustomobject]@{
        ExitCode = $exitCode
        Output = (($output | ForEach-Object { $_.ToString() }) -join "`n")
    }
}

Assert-True (Test-Path -LiteralPath $projectFile -PathType Leaf) 'Native host .csproj is missing.'
Assert-PowerShellParses $installerPath
Assert-PowerShellParses $setupPath
Assert-PowerShellParses $uninstallerPath
Assert-PowerShellParses $PSCommandPath

$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
Assert-True ($null -ne $dotnet) '.NET SDK is required. Install the .NET 10 SDK before running native tests.'
$sdkOutput = & dotnet --list-sdks
Assert-True ($LASTEXITCODE -eq 0) 'dotnet --list-sdks failed.'
Assert-True ([bool]($sdkOutput | Where-Object { $_ -match '^10\.' })) '.NET 10 SDK was not found.'
Write-Host 'PASS .NET 10 SDK detected' -ForegroundColor Green

# Snapshot the real Chrome registration. Test mode must not touch it.
$registryBase = [Microsoft.Win32.Registry]::CurrentUser
$productionKeyBefore = $registryBase.OpenSubKey($productionRegistryRelativePath, $false)
$productionManifestBefore = if ($productionKeyBefore) { $productionKeyBefore.GetValue('') } else { $null }
if ($productionKeyBefore) { $productionKeyBefore.Dispose() }

try {
    Write-Host 'Running the actual installer in isolated test mode (publish + manifest + HKCU test registration)...' -ForegroundColor Cyan
    $installArguments = @(
        '-ExtensionId', $validExtensionId,
        '-Browser', 'Chrome',
        '-TestMode',
        '-TestRunId', $testRunId
    )
    $installResult = Invoke-IsolatedInstaller -InstallerArguments $installArguments
    if ($installResult.ExitCode -ne 0) {
        throw "Installer integration test failed (exit $($installResult.ExitCode)).`n$($installResult.Output)"
    }

    Assert-True (Test-Path -LiteralPath $testRegistryPath) 'Installer did not create the isolated test registry key.'
    $testKey = $registryBase.OpenSubKey($testRegistryRelativePath, $false)
    Assert-True ($null -ne $testKey) 'Could not open the installer test registry key.'
    try { $registeredManifestPath = [string]$testKey.GetValue('') } finally { $testKey.Dispose() }

    $expectedManifestPath = Join-Path $testRoot 'pocketfiles-native-host.json'
    Assert-True ($registeredManifestPath -eq $expectedManifestPath) 'Registry default value does not point to the generated test manifest.'
    Assert-True (Test-Path -LiteralPath $registeredManifestPath -PathType Leaf) 'Generated Native Messaging manifest is missing.'

    $manifest = Get-Content -LiteralPath $registeredManifestPath -Raw | ConvertFrom-Json
    Assert-True ($manifest.name -eq 'com.pocketfiles.native') 'Generated manifest has an unexpected host name.'
    Assert-True ($manifest.type -eq 'stdio') 'Generated manifest type must be stdio.'
    Assert-True ($manifest.allowed_origins -contains "chrome-extension://$validExtensionId/") 'Generated manifest does not allow the supplied extension ID.'
    Assert-True (Test-Path -LiteralPath $manifest.path -PathType Leaf) 'Published native host executable is missing.'
    Assert-True ([System.IO.Path]::GetFullPath($manifest.path).StartsWith([System.IO.Path]::GetFullPath((Join-Path $testRoot 'publish')), [System.StringComparison]::OrdinalIgnoreCase)) 'Test manifest points outside the isolated test publish folder.'
    Write-Host 'PASS installer: dotnet publish, manifest generation, executable verification, and isolated registry registration' -ForegroundColor Green

    # Exercise the end-user prebuilt-host path separately. This verifies that
    # installation copies a prepared executable and registers it without invoking dotnet.
    $prebuiltRunId = [guid]::NewGuid().ToString('N')
    $prebuiltSource = Join-Path ([System.IO.Path]::GetTempPath()) ('PocketFiles.NativeHost.PrebuiltTest.' + $prebuiltRunId + '.exe')
    $prebuiltBytes = [byte[]](0x4D, 0x5A, 0x50, 0x46, 0x2D, 0x50, 0x52, 0x45, 0x42, 0x55, 0x49, 0x4C, 0x54)
    [System.IO.File]::WriteAllBytes($prebuiltSource, $prebuiltBytes)
    try {
        $prebuiltArguments = @(
            '-ExtensionId', $validExtensionId,
            '-Browser', 'Chrome',
            '-TestMode',
            '-TestRunId', $prebuiltRunId,
            '-PrebuiltHostPath', $prebuiltSource
        )
        $prebuiltResult = Invoke-IsolatedInstaller -InstallerArguments $prebuiltArguments
        if ($prebuiltResult.ExitCode -ne 0) {
            throw "Prebuilt installer integration test failed (exit $($prebuiltResult.ExitCode)).`n$($prebuiltResult.Output)"
        }
        $prebuiltTestRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('PocketFiles.NativeHost.InstallTest.' + $prebuiltRunId)
        $prebuiltManifestPath = Join-Path $prebuiltTestRoot 'pocketfiles-native-host.json'
        Assert-True (Test-Path -LiteralPath $prebuiltManifestPath -PathType Leaf) 'Prebuilt install did not generate its Native Messaging manifest.'
        $prebuiltManifest = Get-Content -LiteralPath $prebuiltManifestPath -Raw | ConvertFrom-Json
        Assert-True (Test-Path -LiteralPath $prebuiltManifest.path -PathType Leaf) 'Prebuilt install did not copy the executable into the isolated release directory.'
        $copiedBytes = [System.IO.File]::ReadAllBytes([string]$prebuiltManifest.path)
        Assert-True ([Convert]::ToBase64String($copiedBytes) -eq [Convert]::ToBase64String($prebuiltBytes)) 'Prebuilt executable contents changed during installation.'
        Assert-True ($prebuiltResult.Output -match 'Installing the verified precompiled PocketFiles Windows Native Host') 'Prebuilt installer path did not execute.'
        Assert-True ($prebuiltResult.Output -notmatch 'Building the PocketFiles Windows Native Host from source') 'Prebuilt installer path unexpectedly attempted a source build.'
        Write-Host 'PASS prebuilt-host installer path copies and registers a prepared executable without a source build' -ForegroundColor Green
    } finally {
        if (Test-Path -LiteralPath $prebuiltSource) { Remove-Item -LiteralPath $prebuiltSource -Force -ErrorAction SilentlyContinue }
        $prebuiltRegistryRoot = 'HKCU:\Software\PocketFiles\InstallerTests\' + $prebuiltRunId
        if (Test-Path -LiteralPath $prebuiltRegistryRoot) { Remove-Item -LiteralPath $prebuiltRegistryRoot -Recurse -Force -ErrorAction SilentlyContinue }
        $prebuiltTempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('PocketFiles.NativeHost.InstallTest.' + $prebuiltRunId)
        if (Test-Path -LiteralPath $prebuiltTempRoot) { Remove-Item -LiteralPath $prebuiltTempRoot -Recurse -Force -ErrorAction SilentlyContinue }
    }

    # Validation failures must return non-zero before creating files or registry entries.
    $invalidIdArguments = @(
        '-ExtensionId', 'not-a-valid-extension-id',
        '-Browser', 'Chrome',
        '-TestMode',
        '-TestRunId', ([guid]::NewGuid().ToString('N'))
    )
    $invalidId = Invoke-IsolatedInstaller -InstallerArguments $invalidIdArguments
    Assert-True ($invalidId.ExitCode -ne 0) 'Installer accepted an invalid extension ID.'
    Write-Host 'PASS installer rejects invalid extension IDs' -ForegroundColor Green

    $invalidBrowserArguments = @(
        '-ExtensionId', $validExtensionId,
        '-Browser', 'Firefox',
        '-TestMode',
        '-TestRunId', ([guid]::NewGuid().ToString('N'))
    )
    $invalidBrowser = Invoke-IsolatedInstaller -InstallerArguments $invalidBrowserArguments
    Assert-True ($invalidBrowser.ExitCode -ne 0) 'Installer accepted an unsupported browser.'
    Write-Host 'PASS installer rejects unsupported browsers' -ForegroundColor Green

    # Verify that isolated testing did not change the actual Chrome registration.
    $productionKeyAfter = $registryBase.OpenSubKey($productionRegistryRelativePath, $false)
    $productionManifestAfter = if ($productionKeyAfter) { $productionKeyAfter.GetValue('') } else { $null }
    if ($productionKeyAfter) { $productionKeyAfter.Dispose() }
    Assert-True ($productionManifestBefore -eq $productionManifestAfter) 'Test mode unexpectedly changed the real Chrome Native Messaging registration.'
    Write-Host 'PASS test mode leaves the real Chrome registration unchanged' -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $testRegistryPath) {
        Remove-Item -LiteralPath $testRegistryPath -Recurse -Force -ErrorAction SilentlyContinue
    }
    $testRegistryParent = 'HKCU:\Software\PocketFiles\InstallerTests\' + $testRunId
    if (Test-Path -LiteralPath $testRegistryParent) {
        Remove-Item -LiteralPath $testRegistryParent -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $testRoot) {
        Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ''
Write-Host 'All Windows native build and installer tests passed.' -ForegroundColor Green
