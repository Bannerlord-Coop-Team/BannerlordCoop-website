$ErrorActionPreference = 'Stop'

$installer = Join-Path $PSScriptRoot '..\installer\install.ps1'
$parseErrors = $null
[void][Management.Automation.Language.Parser]::ParseFile(
    $installer,
    [ref]$null,
    [ref]$parseErrors
)
if ($parseErrors.Count -gt 0) {
    throw ($parseErrors | Out-String)
}

$env:BANNERLORDCOOP_INSTALLER_TEST = '1'
try {
    . $installer
} finally {
    Remove-Item Env:BANNERLORDCOOP_INSTALLER_TEST -ErrorAction SilentlyContinue
}

$crcSupport = @(Get-InstallationSupportLines '7-Zip failed to extract C:\\temp\\server-base.7z.')
if ($crcSupport -match 'GoodbyeDPI') {
    throw 'A 7-Zip integrity failure received the unrelated DNS-tool hint.'
}
if (-not ($crcSupport -match '7-Zip integrity checks')) {
    throw 'A 7-Zip integrity failure did not receive archive-specific guidance.'
}

$downloadSupport = @(Get-InstallationSupportLines 'dedicated server download did not match the published SHA-256 hash.')
if (-not ($downloadSupport -match 'GoodbyeDPI')) {
    throw 'A download integrity failure lost the network troubleshooting hint.'
}

$sampleClient = 'C:\Games\Mount & Blade II Bannerlord\Modules\Coop'
$sampleServer = 'C:\BannerlordCoop Server'
$clientSummary = (Show-InstallationComplete -ClientPath $sampleClient -NoWait 6>&1 | Out-String)
$bannerLines = @($clientSummary -split "`r?`n" | Select-Object -Skip 1 | Select-Object -First 15)
if (($bannerLines | Measure-Object -Property Length -Maximum).Maximum -gt 80 -or
    $clientSummary -notmatch '\|######\|' -or
    $clientSummary -notmatch [regex]::Escape("Client: $sampleClient") -or
    $clientSummary -match 'Dedicated server:' -or
    $clientSummary -match 'PARTY READY|party is ready' -or
    $clientSummary -notmatch 'Press Enter to close the installer\.') {
    throw 'The client-only completion summary is incomplete.'
}
$serverSummary = (Show-InstallationComplete -ServerPath $sampleServer -NoWait 6>&1 | Out-String)
if ($serverSummary -notmatch [regex]::Escape("Dedicated server: $sampleServer") -or
    $serverSummary -match 'Client:') {
    throw 'The server-only completion summary is incomplete.'
}
$combinedSummary = (Show-InstallationComplete -ClientPath $sampleClient -ServerPath $sampleServer -NoWait 6>&1 | Out-String)
if ($combinedSummary -notmatch [regex]::Escape("Client: $sampleClient") -or
    $combinedSummary -notmatch [regex]::Escape("Dedicated server: $sampleServer")) {
    throw 'The combined completion summary did not show both installation locations.'
}
$summaryLines = @($combinedSummary -split "`r?`n")
$completionLine = [array]::IndexOf($summaryLines, 'Installation complete!')
if ($completionLine -lt 1) {
    throw 'The completion summary did not contain the expected status line.'
}
$artLines = @($summaryLines[0..($completionLine - 1)] | Where-Object { $_.Length -gt 0 })
if ($artLines -notcontains ($artLines | Where-Object { $_ -match '\|######\|' } | Select-Object -First 1)) {
    throw 'The completion artwork did not include the twin war banners.'
}
if ($artLines | Where-Object { $_.Length -gt 80 }) {
    throw 'The completion artwork exceeds the 80-column installer window.'
}

if ((Get-ShortCommitSha ('a' * 40)) -ne 'aaaaaaa') {
    throw 'The nightly commit SHA was not shortened for display.'
}
if ((Get-NightlyDisplayDate '2026-08-14' '2026-08-15T05:50:41.0000000Z') -ne '2026-08-15') {
    throw 'A nightly completed after Central midnight did not use its completion date.'
}
if ((Get-NightlyDisplayDate '2026-08-14' '2026-08-15T04:59:59Z') -ne '2026-08-14') {
    throw 'A nightly completed before Central midnight used the next UTC date.'
}
if ((Get-NightlyDisplayDate '2026-08-14' 'invalid') -ne '2026-08-14') {
    throw 'An invalid nightly completion timestamp did not fall back to its release date.'
}

$root = Join-Path ([IO.Path]::GetTempPath()) ('BannerlordCoopInstallerTests-' + [guid]::NewGuid().ToString('N'))
try {
    $modules = Join-Path $root 'Mount & Blade II Bannerlord\Modules'
    New-Item -ItemType Directory -Path (Join-Path $root 'Mount & Blade II Bannerlord\bin\Win64_Shipping_Client') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $modules 'Native') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $modules 'Native\SubModule.xml') -Force | Out-Null

    if (-not (Test-BannerlordModulesPath $modules)) {
        throw 'A valid Bannerlord Modules path was rejected.'
    }
    if (Test-BannerlordModulesPath (Split-Path -Parent $modules)) {
        throw 'The game root was accepted where the Modules folder is required.'
    }
    if (Test-BannerlordModulesPath (Join-Path $root 'unrelated')) {
        throw 'An unrelated path was accepted as a Bannerlord Modules folder.'
    }
} finally {
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}

$steamRoot = Join-Path ([IO.Path]::GetTempPath()) ('BannerlordCoopSteamRootTests-' + [guid]::NewGuid().ToString('N'))
try {
    $libraryFolder = Join-Path $steamRoot 'steamapps'
    New-Item -ItemType Directory -Path $libraryFolder -Force | Out-Null
    $usedDriveNames = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Name.ToUpperInvariant() })
    $missingDriveName = @(68..90 | ForEach-Object { ([char]$_).ToString() } | Where-Object { $usedDriveNames -notcontains $_ }) | Select-Object -First 1
    if (-not $missingDriveName) { throw 'The stale Steam library test requires an unavailable drive letter.' }
    $staleLibrary = $missingDriveName + ':\StaleSteamLibrary'
    $escapedLibrary = $staleLibrary.Replace('\', '\\')
    $availableLibrary = Join-Path $steamRoot 'secondary-library'
    New-Item -ItemType Directory -Path $availableLibrary -Force | Out-Null
    $escapedAvailableLibrary = $availableLibrary.Replace('\', '\\')
    Set-Content -LiteralPath (Join-Path $libraryFolder 'libraryfolders.vdf') -Value "`"libraryfolders`"`n{`n  `"0`" { `"path`" `"$escapedLibrary`" }`n  `"1`" { `"path`" `"$escapedAvailableLibrary`" }`n}"

    $detectedRoots = @(Get-SteamRoots -AdditionalRoots @($steamRoot, $staleLibrary))
    if ($detectedRoots -contains (Get-NormalizedPath $staleLibrary)) {
        throw 'An unavailable Steam library drive was accepted.'
    }
    if ($detectedRoots -notcontains (Get-NormalizedPath $steamRoot)) {
        throw 'The accessible Steam root was not retained.'
    }
    if ($detectedRoots -notcontains (Get-NormalizedPath $availableLibrary)) {
        throw 'An accessible Steam library from libraryfolders.vdf was not retained.'
    }
} finally {
    Remove-Item -LiteralPath $steamRoot -Recurse -Force -ErrorAction SilentlyContinue
}

$validManifest = [pscustomobject]@{
    version = 2
    kind = 'bannerlordcoop-nightly-publication'
    releaseDate = '2026-08-03'
    builtAt = '2026-08-04T05:30:00Z'
    headSha = 'a' * 40
    serverSha = '1' * 40
    clientRunId = '12345678901'
    serverRunId = '12345678902'
    client = [pscustomobject]@{
        fileName = 'Coop 08-03-2026.7z'
        bytes = 7000000
        sha256 = 'b' * 64
        publicUrl = $script:ClientArchiveUri
    }
    server = [pscustomobject]@{
        fileName = 'BannerlordCoop-DedicatedServer-Win64-2026-08-03-coop-aaaaaaa.7z'
        bytes = 4380000000
        sha256 = 'c' * 64
        publicUrl = "$($script:NightlyGatewayUri)/v1/artifacts/nightly/windows/full/$('a' * 40)/$('1' * 40)/$('c' * 64)/BannerlordCoop-DedicatedServer-Win64.7z"
        incremental = [pscustomobject]@{
            version = 1
            layout = 'base-overlay-v1'
            baseFingerprint = 'd' * 64
            compatibleBaseFingerprints = @()
            base = [pscustomobject]@{
                fileName = 'BannerlordCoop-DedicatedServer-Win64-Base.7z'
                bytes = 4300000000
                sha256 = 'e' * 64
                publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/windows/base/v1/' + ('d' * 64) + '/' + ('e' * 64) + '/server-base.7z'
            }
            update = [pscustomobject]@{
                fileName = 'BannerlordCoop-DedicatedServer-Win64-Update.7z'
                bytes = 12000000
                sha256 = 'f' * 64
                publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('f' * 64) + '/server-update.7z'
            }
        }
    }
    container = [pscustomobject]@{
        repository = 'ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server'
        manifestDigest = 'sha256:' + ('9' * 64)
        digestReference = 'ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server@sha256:' + ('9' * 64)
        immutableReference = 'ghcr.io/bannerlord-coop-team/bannerlord-coop-dedicated-server:nightly-' + ('1' * 12) + '-' + ('a' * 12) + '-' + ('9' * 64)
    }
}
function Invoke-RestMethod {
    param($Method, $Uri, $Headers)
    return $script:ManifestResponse
}
$script:ManifestResponse = $validManifest
$script:NightlyAccessToken = 't' * 43
$nightlyHeaders = Get-NightlyHeaders
if ([string]$nightlyHeaders[$script:NightlyManifestVersionHeader] -cne '2') {
    throw 'The nightly installer did not request the v2 manifest explicitly.'
}
$result = Get-ReleaseManifest
if ($result.releaseDate -ne '2026-08-03') {
    throw 'A valid release manifest was rejected.'
}
$legacyClientSha = 'b' * 64
$legacyClientKey = "nightly/clients/$($validManifest.headSha)/$legacyClientSha/Coop.7z"
$legacyManifest = [pscustomobject]@{
    version = 1
    releaseDate = '2026-08-03'
    builtAt = '2026-08-04T05:30:00Z'
    headSha = $validManifest.headSha
    client = [pscustomobject]@{
        fileName = 'Coop 08-03-2026.7z'
        key = $legacyClientKey
        bytes = 7000000
        sha256 = $legacyClientSha
        publicUrl = "$($script:NightlyGatewayUri)/v1/artifacts/$legacyClientKey"
    }
    server = [pscustomobject]@{
        fileName = 'BannerlordCoop-DedicatedServer-Win64-2026-08-03-coop-aaaaaaa.7z'
        bytes = 4380000000
        sha256 = 'c' * 64
        publicUrl = $script:ServerArchiveUri
        incremental = $validManifest.server.incremental
    }
}
$script:ManifestResponse = $legacyManifest
$legacyResult = Get-ReleaseManifest
if ($legacyResult.version -ne 1 -or $legacyResult.headSha -cne $legacyManifest.headSha) {
    throw 'A valid legacy v1 release manifest was rejected.'
}
$legacyBad = $legacyManifest.PSObject.Copy()
$legacyBad.server = $legacyManifest.server.PSObject.Copy()
$legacyBad.server.publicUrl = 'https://example.invalid/server.7z'
$script:ManifestResponse = $legacyBad
$rejected = $false
try { Get-ReleaseManifest | Out-Null } catch { $rejected = $true }
if (-not $rejected) {
    throw 'A legacy v1 release manifest containing an untrusted server URL was accepted.'
}
$script:ManifestResponse = $validManifest
$clientOnlyManifest = $validManifest.PSObject.Copy()
$clientOnlyManifest.PSObject.Properties.Remove('server')
$script:ManifestResponse = $clientOnlyManifest
$rejected = $false
try { Get-ReleaseManifest $true | Out-Null } catch { $rejected = $true }
if (-not $rejected) {
    throw 'A client-only nightly manifest was accepted.'
}
$immutableManifest = $validManifest.PSObject.Copy()
$immutableManifest.client = $validManifest.client.PSObject.Copy()
$immutableManifest.client.publicUrl = "$($script:NightlyGatewayUri)/v1/artifacts/nightly/clients/$($immutableManifest.headSha)/$($immutableManifest.client.sha256)/Coop.7z"
$script:ManifestResponse = $immutableManifest
$immutableResult = Get-ReleaseManifest
if ($immutableResult.client.publicUrl -ne $immutableManifest.client.publicUrl) {
    throw 'A valid content-addressed client manifest was rejected.'
}
$script:ManifestResponse = $immutableManifest.PSObject.Copy()
$script:ManifestResponse.client = $immutableManifest.client.PSObject.Copy()
$script:ManifestResponse.client.publicUrl = "$($script:NightlyGatewayUri)/v1/artifacts/nightly/clients/$('c' * 40)/$($immutableManifest.client.sha256)/Coop.7z"
$rejected = $false
try { Get-ReleaseManifest | Out-Null } catch { $rejected = $true }
if (-not $rejected) {
    throw 'A client artifact URL bound to the wrong commit was accepted.'
}
$script:ManifestResponse = $immutableManifest.PSObject.Copy()
$script:ManifestResponse.client = $immutableManifest.client.PSObject.Copy()
$script:ManifestResponse.client.publicUrl = "$($script:NightlyGatewayUri)/v1/artifacts/nightly/clients/$($immutableManifest.headSha)/$('d' * 64)/Coop.7z"
$rejected = $false
try { Get-ReleaseManifest | Out-Null } catch { $rejected = $true }
if (-not $rejected) {
    throw 'A client artifact URL bound to the wrong archive digest was accepted.'
}
$script:ManifestResponse = $validManifest.PSObject.Copy()
$script:ManifestResponse.client = $validManifest.client.PSObject.Copy()
$script:ManifestResponse.client.publicUrl = 'https://example.invalid/Coop.7z'
$rejected = $false
try {
    Get-ReleaseManifest | Out-Null
} catch {
    $rejected = $true
}
if (-not $rejected) {
    throw 'A release manifest containing an untrusted client URL was accepted.'
}
$script:ManifestResponse = $validManifest.PSObject.Copy()
$script:ManifestResponse.server = $validManifest.server.PSObject.Copy()
$script:ManifestResponse.server.incremental = $validManifest.server.incremental.PSObject.Copy()
$script:ManifestResponse.server.incremental.update = $validManifest.server.incremental.update.PSObject.Copy()
$script:ManifestResponse.server.incremental.update.publicUrl = 'https://example.invalid/server-update.7z'
$rejected = $false
try { Get-ReleaseManifest | Out-Null } catch { $rejected = $true }
if (-not $rejected) {
    throw 'An incremental release containing an untrusted update URL was accepted.'
}

function Invoke-RestMethod {
    param($Method, $Uri, $Headers)
    $response = [pscustomobject]@{ StatusCode = 404 }
    $exception = [Net.WebException]::new('Not Found')
    Add-Member -InputObject $exception -MemberType NoteProperty -Name Response -Value $response -Force
    throw $exception
}
$rejectedMessage = $null
try { Get-ReleaseManifest | Out-Null } catch { $rejectedMessage = $_.Exception.Message }
if ($rejectedMessage -notmatch "^Last night's supporter client and dedicated-server nightly is not available yet\.") {
    throw 'A missing combined nightly manifest did not produce the expected installer guidance.'
}
$rejectedMessage = $null
try { Get-ReleaseManifest $true | Out-Null } catch { $rejectedMessage = $_.Exception.Message }
if ($rejectedMessage -notmatch "^Last night's supporter client nightly is not available yet\.") {
    throw 'A missing client nightly manifest did not produce the expected installer guidance.'
}

function Get-Archive {
    param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
    New-Item -ItemType File -Path $Destination -Force | Out-Null
}
# Releases before the rename ship BannerlordCoopServer.exe; later ones ship ServerTUI.exe and ServerGUI.exe.
$script:FixtureLaunchers = @('BannerlordCoopServer.exe')
$script:FixtureRevision = 'first'
function Expand-SevenZipArchive {
    param($SevenZip, $Archive, $Destination)
    if ($Destination -like '*client-stage') {
        New-Item -ItemType Directory -Path (Join-Path $Destination 'Coop\bin\Win64_Shipping_Client') -Force | Out-Null
        New-Item -ItemType File -Path (Join-Path $Destination 'Coop\SubModule.xml') -Force | Out-Null
        New-Item -ItemType File -Path (Join-Path $Destination 'Coop\bin\Win64_Shipping_Client\Coop.Core.dll') -Force | Out-Null
        return
    }
    New-Item -ItemType Directory -Path (Join-Path $Destination 'engine\bin\Win64_Shipping_Server') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\bin\Win64_Shipping_Server\TaleWorlds.Starter.DotNetCore.dll') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\bin\Win64_Shipping_Server\DedicatedServer.Core.dll') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\bin\Win64_Shipping_Server\TaleWorlds.Starter.DotNetCore.deps.json') -Force | Out-Null
    foreach ($name in @(
        'System.Diagnostics.DiagnosticSource.dll',
        'System.Threading.Channels.dll',
        'System.Collections.Immutable.dll',
        'System.Text.Json.dll',
        'System.Reflection.Metadata.dll',
        'System.Text.Encoding.CodePages.dll',
        'System.IO.Pipelines.dll',
        'System.Text.Encodings.Web.dll',
        'Microsoft.Bcl.AsyncInterfaces.dll'
    )) {
        New-Item -ItemType File -Path (Join-Path $Destination "engine\bin\Win64_Shipping_Server\$name") -Force | Out-Null
    }
    New-Item -ItemType Directory -Path (Join-Path $Destination 'engine\Modules\Native') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\Modules\Native\SubModule.xml') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $Destination 'engine\Modules\Coop\bin\Win64_Shipping_Server') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\Modules\Coop\SubModule.xml') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\Modules\Coop\bin\Win64_Shipping_Server\Coop.Core.dll') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $Destination 'engine\Modules\DedicatedServer.Windows\bin\Win64_Shipping_Server') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\Modules\DedicatedServer.Windows\SubModule.xml') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\Modules\DedicatedServer.Windows\bin\Win64_Shipping_Server\DedicatedServer.Windows.dll') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\Modules\DedicatedServer.Windows\bin\Win64_Shipping_Server\DedicatedServer.Core.dll') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $Destination 'server-data\Game Saves') -Force | Out-Null
    foreach ($launcher in $script:FixtureLaunchers) {
        Set-Content -LiteralPath (Join-Path $Destination $launcher) -Value "$launcher $script:FixtureRevision"
    }
    if ($script:FixtureLaunchers -contains 'ServerGUI.exe') {
        # Server GUI ships with its Electron runtime at the release root.
        New-Item -ItemType Directory -Path (Join-Path $Destination 'resources\app') -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $Destination 'resources\app\main.js') -Value "app $script:FixtureRevision"
        Set-Content -LiteralPath (Join-Path $Destination 'ffmpeg.dll') -Value "ffmpeg $script:FixtureRevision"
        New-Item -ItemType Directory -Path (Join-Path $Destination 'ClientModules\CoodszImageExporter') -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $Destination 'ClientModules\CoodszImageExporter\SubModule.xml') -Value "exporter $script:FixtureRevision"
    }
    New-Item -ItemType File -Path (Join-Path $Destination 'release-info.txt') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $Destination 'server-data\server-config.json') -Value 'new default'
    New-Item -ItemType File -Path (Join-Path $Destination 'server-data\Game Saves\default_new_game.sav') -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $Destination 'engine\bin\Win64_Shipping_Server\default_new_game.sav') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $Destination 'server-data\mod-config.json') -Value 'nightly seed'
}

$installRoot = Join-Path ([IO.Path]::GetTempPath()) ('BannerlordCoopInstallBehaviorTests-' + [guid]::NewGuid().ToString('N'))
try {
    $modules = Join-Path $installRoot 'game\Modules'
    $oldModule = Join-Path $modules 'Coop'
    New-Item -ItemType Directory -Path $oldModule -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $oldModule 'stale.dll') -Force | Out-Null
    $clientWork = Join-Path $installRoot 'client-work'
    New-Item -ItemType Directory -Path $clientWork -Force | Out-Null
    Install-Client $validManifest.client $modules 'unused.exe' $clientWork
    if (Test-Path -LiteralPath (Join-Path $oldModule 'stale.dll')) {
        throw 'The old client was not cleared before installation.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $oldModule 'bin\Win64_Shipping_Client\Coop.Core.dll'))) {
        throw 'The replacement client was not installed.'
    }

    $denied = Get-DeniedClientFileName ([UnauthorizedAccessException]::new("Access to the path 'C:\\Modules\\Coop\\bin\\Win64_Shipping_Client\\Coop.CrashReporter.exe' is denied."))
    if ($denied -cne 'Coop.CrashReporter.exe') {
        throw 'A locked CrashReporter path was not reduced to its file name.'
    }
    function Get-LockedClientProcesses {
        param($ClientPath)
        return @([pscustomobject]@{ ProcessName = 'Coop.CrashReporter'; Path = Join-Path $ClientPath 'bin\\Win64_Shipping_Client\\Coop.CrashReporter.exe' })
    }
    $runningMessage = Get-ClientReplacementFailure -ClientPath $oldModule
    if ($runningMessage -notmatch 'Coop.CrashReporter.exe is still running' -or
        $runningMessage -notmatch 'Close Bannerlord and Coop.CrashReporter.exe') {
        throw 'A running crash reporter did not produce the expected replacement guidance.'
    }
    function Get-LockedClientProcesses {
        param($ClientPath)
        return @()
    }
    $deniedMessage = Get-ClientReplacementFailure -ClientPath $oldModule -FailedPath 'Coop.CrashReporter.exe'
    if ($deniedMessage -notmatch [regex]::Escape("access to 'Coop.CrashReporter.exe' was denied")) {
        throw 'An access-denied client replacement did not name the locked file.'
    }

    foreach ($serverExecutable in @('BannerlordCoopServer.exe', 'ServerTUI.exe')) {
        $script:FixtureLaunchers = @($serverExecutable)
        $freshServer = Join-Path $installRoot "fresh-$serverExecutable"
        Install-Server $validManifest.server $freshServer 'unused.exe'
        if (-not (Test-Path -LiteralPath (Join-Path $freshServer $serverExecutable) -PathType Leaf)) {
            throw "The fresh dedicated server install did not publish $serverExecutable."
        }
    }
    $script:FixtureLaunchers = @('BannerlordCoopServer.exe')
    $server = Join-Path $installRoot 'server'
    New-Item -ItemType Directory -Path (Join-Path $server 'server-data\Game Saves') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $server 'server-data\server-config.json') -Value 'my configuration'
    Set-Content -LiteralPath (Join-Path $server 'server-data\mod-config.json') -Value 'my gameplay configuration'
    Set-Content -LiteralPath (Join-Path $server 'server-data\Game Saves\saveauto1.sav') -Value 'my save'
    Install-Server $validManifest.server $server 'unused.exe'
    if ((Get-Content -LiteralPath (Join-Path $server 'server-data\server-config.json') -Raw).Trim() -ne 'my configuration') {
        throw 'An existing server configuration was overwritten.'
    }
    if ((Get-Content -LiteralPath (Join-Path $server 'server-data\Game Saves\saveauto1.sav') -Raw).Trim() -ne 'my save') {
        throw 'An existing server save was overwritten.'
    }
    if ((Get-Content -LiteralPath (Join-Path $server 'server-data\mod-config.json') -Raw).Trim() -ne 'my gameplay configuration') {
        throw 'An existing gameplay configuration was overwritten.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $server 'BannerlordCoopServer.exe'))) {
        throw 'The dedicated server was not installed.'
    }
    $state = Get-ServerInstallState $server
    if ($null -eq $state -or $state.baseFingerprint -ne ('d' * 64)) {
        throw 'The incremental install state was not recorded.'
    }
    $script:DownloadedLabels = @()
    function Get-Archive {
        param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
        $script:DownloadedLabels += $Label
        New-Item -ItemType File -Path $Destination -Force | Out-Null
    }
    Install-Server $validManifest.server $server 'unused.exe'
    if ($script:DownloadedLabels -contains 'dedicated server base') {
        throw 'A matching incremental server base was downloaded again.'
    }
    if ($script:DownloadedLabels.Count -ne 0) {
        throw 'An already-current incremental server downloaded release data again.'
    }
    $nextRelease = $validManifest.server.PSObject.Copy()
    $nextRelease.incremental = $validManifest.server.incremental.PSObject.Copy()
    $nextRelease.incremental.base = $validManifest.server.incremental.base.PSObject.Copy()
    $nextRelease.incremental.update = $validManifest.server.incremental.update.PSObject.Copy()
    $nextRelease.incremental.base.sha256 = '8' * 64
    $nextRelease.incremental.base.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/windows/base/v1/' + ('d' * 64) + '/' + ('8' * 64) + '/server-base.7z'
    $nextRelease.incremental.update.sha256 = '9' * 64
    $nextRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('9' * 64) + '/server-update.7z'
    $script:DownloadedLabels = @()
    $script:FixtureLaunchers = @('ServerTUI.exe')
    Install-Server $nextRelease $server 'unused.exe'
    $script:FixtureLaunchers = @('BannerlordCoopServer.exe')
    if (-not (Test-Path -LiteralPath (Join-Path $server 'ServerTUI.exe') -PathType Leaf)) {
        throw 'The incremental update did not publish ServerTUI.exe.'
    }
    if ($script:DownloadedLabels.Count -ne 1 -or $script:DownloadedLabels[0] -ne 'dedicated server update') {
        throw 'A routine incremental update did not download exactly one small update artifact.'
    }
    if ((Get-ServerInstallState $server).updateSha256 -ne ('9' * 64)) {
        throw 'The incremental update state was not advanced.'
    }
    if ((Get-ServerInstallState $server).baseSha256 -ne ('e' * 64)) {
        throw 'A compatible overlay replaced the SHA of the base that is actually installed.'
    }
    if ((Get-Content -LiteralPath (Join-Path $server 'server-data\mod-config.json') -Raw).Trim() -ne 'my gameplay configuration') {
        throw 'A routine incremental update overwrote the gameplay configuration.'
    }
    $migratedRelease = $nextRelease.PSObject.Copy()
    $migratedRelease.incremental = $nextRelease.incremental.PSObject.Copy()
    $migratedRelease.incremental.update = $nextRelease.incremental.update.PSObject.Copy()
    $migratedRelease.incremental.baseFingerprint = '7' * 64
    $migratedRelease.incremental.compatibleBaseFingerprints = @('d' * 64)
    $migratedRelease.incremental.update.sha256 = '6' * 64
    $migratedRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('6' * 64) + '/server-update.7z'
    $script:DownloadedLabels = @()
    Install-Server $migratedRelease $server 'unused.exe'
    if ($script:DownloadedLabels.Count -ne 1 -or $script:DownloadedLabels[0] -ne 'dedicated server update') {
        throw 'A declared compatible legacy fingerprint triggered a full base download.'
    }
    $migratedState = Get-ServerInstallState $server
    if ($migratedState.baseFingerprint -ne ('7' * 64) -or $migratedState.baseSha256 -ne ('e' * 64)) {
        throw 'A compatible legacy base was not canonicalized without losing its actual SHA.'
    }

    $serverDll = 'engine\Modules\DedicatedServer.Windows\bin\Win64_Shipping_Server\DedicatedServer.Windows.dll'
    $oldFiles = [ordered]@{
        'BannerlordCoopServerManager.exe' = 'old manager'
        'resources\app\main.js' = 'old app'
        'resources\old.txt' = 'old file'
        'ClientModules\MyCustomMod\SubModule.xml' = 'my mod'
    }
    function New-ServerScenario {
        param(
            [string]$Name,
            [object]$Release = $validManifest.server,
            [string[]]$Launchers = @('BannerlordCoopServer.exe')
        )

        $path = Join-Path $installRoot $Name
        $priorLaunchers = $script:FixtureLaunchers
        $priorRevision = $script:FixtureRevision
        try {
            $script:FixtureLaunchers = $Launchers
            $script:FixtureRevision = 'first'
            Install-Server $Release $path 'unused.exe'
        } finally {
            $script:FixtureLaunchers = $priorLaunchers
            $script:FixtureRevision = $priorRevision
        }
        return $path
    }
    function New-LegacyServerScenario {
        param([string]$Name)

        $path = New-ServerScenario $Name
        foreach ($oldFile in $oldFiles.GetEnumerator()) {
            $oldPath = Join-Path $path $oldFile.Key
            New-Item -ItemType Directory -Path (Split-Path -Parent $oldPath) -Force | Out-Null
            Set-Content -LiteralPath $oldPath -Value $oldFile.Value
        }
        return $path
    }
    function Get-ScenarioMarker {
        param([string]$Path)
        return Get-Content -LiteralPath (Join-Path $Path '.bannerlordcoop-install.json') -Raw
    }
    function Test-OldServerFiles {
        param([string]$ServerPath)
        foreach ($oldFile in $oldFiles.GetEnumerator()) {
            $oldPath = Join-Path $ServerPath $oldFile.Key
            if (-not (Test-Path -LiteralPath $oldPath -PathType Leaf) -or
                (Get-Content -LiteralPath $oldPath -Raw).Trim() -cne $oldFile.Value) { return $false }
        }
        return (Get-Content -LiteralPath (Join-Path $ServerPath 'BannerlordCoopServer.exe') -Raw).Trim() -ceq 'BannerlordCoopServer.exe first'
    }
    function Get-KeptRollback {
        param([string]$Message)
        if ($Message -notmatch 'Your previous server files are kept in (.+)\. Copy them back') { return $null }
        return $Matches[1]
    }
    function Get-InstallerWorkspaces {
        return @(Get-ChildItem -LiteralPath $installRoot -Force -Filter '.bannerlordcoop-installer-*')
    }
    $script:FixtureLaunchers = @('ServerTUI.exe', 'ServerGUI.exe')
    $script:FixtureRevision = 'second'
    $renamedRelease = $migratedRelease.PSObject.Copy()
    $renamedRelease.incremental = $migratedRelease.incremental.PSObject.Copy()
    $renamedRelease.incremental.update = $migratedRelease.incremental.update.PSObject.Copy()
    $renamedRelease.incremental.update.sha256 = '5' * 64
    $renamedRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('5' * 64) + '/server-update.7z'

    # A Server GUI copy failure rolls the renamed update back.
    $server = New-LegacyServerScenario 'rollback-server'
    $beforeRollback = Get-ScenarioMarker $server
    function Copy-Item {
        param([string]$LiteralPath, [string]$Destination, [switch]$Recurse, [switch]$Force)
        if ($LiteralPath -like '*\update-stage\ServerGUI.exe') { throw 'Simulated Server GUI copy failure.' }
        Microsoft.PowerShell.Management\Copy-Item -LiteralPath $LiteralPath -Destination $Destination -Recurse:$Recurse -Force:$Force
    }
    $rollbackMessage = $null
    try { Install-Server $renamedRelease $server 'unused.exe' } catch { $rollbackMessage = $_.Exception.Message }
    Remove-Item -LiteralPath Function:\Copy-Item
    if ($rollbackMessage -cne 'Simulated Server GUI copy failure.' -or
        (Get-ScenarioMarker $server) -cne $beforeRollback -or
        @('ServerTUI.exe', 'ServerGUI.exe', 'ffmpeg.dll', 'ClientModules\CoodszImageExporter' | Where-Object { Test-Path -LiteralPath (Join-Path $server $_) }).Count -ne 0 -or
        -not (Test-OldServerFiles $server) -or
        (Get-InstallerWorkspaces).Count -ne 0 -or
        @(Get-ChildItem -LiteralPath $installRoot -Force -Filter '.bannerlordcoop-rollback-*').Count -ne 0) {
        throw 'A failed Server GUI copy did not roll the renamed update back to the old install.'
    }

    # A restore that fails keeps the rollback copy and names it.
    $server = New-LegacyServerScenario 'failed-restore-server'
    $beforeRestore = Get-ScenarioMarker $server
    function Copy-Item {
        [CmdletBinding()]
        param([string]$LiteralPath, [string]$Destination, [switch]$Recurse, [switch]$Force)
        if ($LiteralPath -like '*\update-stage\ServerGUI.exe') { throw 'Simulated Server GUI copy failure.' }
        if ($LiteralPath -like "*\.bannerlordcoop-rollback-*\$serverDll") {
            Write-Error 'Simulated restore failure.'
            return
        }
        Microsoft.PowerShell.Management\Copy-Item -LiteralPath $LiteralPath -Destination $Destination -Recurse:$Recurse -Force:$Force
    }
    $restoreMessage = $null
    try { Install-Server $renamedRelease $server 'unused.exe' } catch { $restoreMessage = $_.Exception.Message }
    Remove-Item -LiteralPath Function:\Copy-Item
    $kept = Get-KeptRollback $restoreMessage
    if ($restoreMessage -notlike "The server update failed and could not be fully rolled back ($serverDll (Simulated restore failure.)).*Simulated Server GUI copy failure." -or
        $null -eq $kept -or -not (Test-Path -LiteralPath (Join-Path $kept $serverDll) -PathType Leaf) -or
        (Get-ScenarioMarker $server) -cne $beforeRestore -or (Get-InstallerWorkspaces).Count -ne 0) {
        throw 'A failed restore did not keep and name the rollback copy.'
    }
    Remove-Item -LiteralPath $kept -Recurse -Force

    # A held file stops the old folder from going, so the update fails before it copies into what is left.
    $server = New-LegacyServerScenario 'held-resources-server'
    $beforeHeld = Get-ScenarioMarker $server
    $held = [IO.File]::Open((Join-Path $server 'resources\app\main.js'), 'Open', 'Read', 'Read')
    $heldMessage = $null
    try { Install-Server $renamedRelease $server 'unused.exe' } catch { $heldMessage = $_.Exception.Message } finally { $held.Dispose() }
    $kept = Get-KeptRollback $heldMessage
    if ($heldMessage -notlike '*could not be fully rolled back (*resources*Could not remove the old resources. Close any program using it and run the installer again.*being used by another process*' -or
        (Test-Path -LiteralPath (Join-Path $server 'resources\resources')) -or
        (Test-Path -LiteralPath (Join-Path $server 'resources\app\app')) -or
        (Get-ScenarioMarker $server) -cne $beforeHeld -or (Get-InstallerWorkspaces).Count -ne 0 -or
        $null -eq $kept -or
        (Get-Content -LiteralPath (Join-Path $kept 'resources\old.txt') -Raw).Trim() -cne 'old file') {
        throw "A folder that could not be removed did not fail the update before the copy: $heldMessage"
    }
    Remove-Item -LiteralPath $kept -Recurse -Force

    $server = New-LegacyServerScenario 'renamed-server'
    $script:DownloadedLabels = @()
    Install-Server $renamedRelease $server 'unused.exe'
    if ($script:DownloadedLabels.Count -ne 1 -or
        (Get-ServerInstallState $server).updateSha256 -ne ('5' * 64) -or
        (Get-Content -LiteralPath (Join-Path $server 'ServerTUI.exe') -Raw).Trim() -cne 'ServerTUI.exe second') {
        throw 'An install from before the rename did not take an incremental update that ships ServerTUI.exe.'
    }
    foreach ($managerFile in @(
        @{ Path = 'ServerGUI.exe'; Contents = 'ServerGUI.exe second' },
        @{ Path = 'ffmpeg.dll'; Contents = 'ffmpeg second' },
        @{ Path = 'resources\app\main.js'; Contents = 'app second' },
        @{ Path = 'ClientModules\CoodszImageExporter\SubModule.xml'; Contents = 'exporter second' },
        @{ Path = 'ClientModules\MyCustomMod\SubModule.xml'; Contents = 'my mod' }
    )) {
        $managerPath = Join-Path $server $managerFile.Path
        if (-not (Test-Path -LiteralPath $managerPath -PathType Leaf) -or
            (Get-Content -LiteralPath $managerPath -Raw).Trim() -cne $managerFile.Contents) {
            throw "The incremental update did not install the Server GUI file $($managerFile.Path)."
        }
    }
    if ((Test-Path -LiteralPath (Join-Path $server 'BannerlordCoopServer.exe')) -or
        (Test-Path -LiteralPath (Join-Path $server 'BannerlordCoopServerManager.exe'))) {
        throw 'The exes the release renamed were left beside ServerTUI.exe and ServerGUI.exe.'
    }
    if ((Get-ServerExecutableName $server) -cne 'ServerTUI.exe') {
        throw 'A server folder with only ServerTUI.exe was not recognized as a server install.'
    }
    if ((Test-Path -LiteralPath (Join-Path $server 'resources\old.txt')) -or (Get-InstallerWorkspaces).Count -ne 0) {
        throw 'A successful update kept a stale runtime file or its workspace.'
    }

    function New-LegacyExeScenario {
        param([string]$Name, $InstalledManager, $StagedManager, [switch]$NoStagedLauncher, [switch]$NoOldManager)
        $legacy = Join-Path $installRoot "legacy-$Name"
        $stage = Join-Path $installRoot "legacy-stage-$Name"
        New-Item -ItemType Directory -Path $legacy, $stage | Out-Null
        Set-Content -LiteralPath (Join-Path $legacy 'ServerTUI.exe') -Value 'launcher'
        Set-Content -LiteralPath (Join-Path $legacy 'BannerlordCoopServer.exe') -Value 'old launcher'
        if (-not $NoOldManager) { Set-Content -LiteralPath (Join-Path $legacy 'BannerlordCoopServerManager.exe') -Value 'old manager' }
        if (-not $NoStagedLauncher) { Set-Content -LiteralPath (Join-Path $stage 'ServerTUI.exe') -Value 'launcher' }
        if ($null -ne $InstalledManager) { Set-Content -LiteralPath (Join-Path $legacy 'ServerGUI.exe') -Value $InstalledManager -NoNewline }
        if ($null -ne $StagedManager) { Set-Content -LiteralPath (Join-Path $stage 'ServerGUI.exe') -Value $StagedManager -NoNewline }
        return $legacy, $stage
    }
    function Get-LegacyExes {
        param([string]$Path)
        return (@('BannerlordCoopServer.exe', 'BannerlordCoopServerManager.exe') | Where-Object {
            Test-Path -LiteralPath (Join-Path $Path $_)
        }) -join ','
    }

    $bothLegacyExes = 'BannerlordCoopServer.exe,BannerlordCoopServerManager.exe'
    $legacy, $legacyStage = New-LegacyExeScenario 'missing-manager' $null $null
    Remove-RenamedServerExes $legacy $legacyStage
    if ((Get-LegacyExes $legacy) -cne $bothLegacyExes) {
        throw 'An update without Server GUI removed an old exe the old manager still needs.'
    }
    # Same size, other bytes: robocopy skips such a file when its time matches too.
    $legacy, $legacyStage = New-LegacyExeScenario 'different-manager' 'gui1' 'gui2'
    Remove-RenamedServerExes $legacy $legacyStage
    if ((Get-LegacyExes $legacy) -cne $bothLegacyExes) {
        throw 'A ServerGUI.exe that does not match the release replaced the old manager.'
    }
    $legacy, $legacyStage = New-LegacyExeScenario 'missing-launcher' 'gui' 'gui' -NoStagedLauncher
    Remove-RenamedServerExes $legacy $legacyStage
    if ((Get-LegacyExes $legacy) -cne $bothLegacyExes) {
        throw 'A release without ServerTUI.exe retired the exes it ships.'
    }
    $legacy, $legacyStage = New-LegacyExeScenario 'unreadable-manager' 'gui' 'gui'
    $heldGui = [IO.File]::Open((Join-Path $legacy 'ServerGUI.exe'), 'Open', 'Read', 'None')
    try { Remove-RenamedServerExes $legacy $legacyStage } finally { $heldGui.Dispose() }
    if ((Get-LegacyExes $legacy) -cne $bothLegacyExes) {
        throw 'A ServerGUI.exe that could not be read caused the old exes to be retired.'
    }
    $legacy, $legacyStage = New-LegacyExeScenario 'held-manager' 'gui' 'gui'
    $heldManager = [IO.File]::Open((Join-Path $legacy 'BannerlordCoopServerManager.exe'), 'Open', 'Read', 'Read')
    try { Remove-RenamedServerExes $legacy $legacyStage } finally { $heldManager.Dispose() }
    if ((Get-LegacyExes $legacy) -cne $bothLegacyExes) {
        throw 'The old launcher was removed while the old manager could not go.'
    }
    $legacy, $legacyStage = New-LegacyExeScenario 'whole-manager' 'gui' 'gui'
    Remove-RenamedServerExes $legacy $legacyStage
    if ((Get-LegacyExes $legacy) -cne '') {
        throw 'A whole ServerGUI.exe did not retire the old manager and launcher.'
    }
    $legacy, $legacyStage = New-LegacyExeScenario 'launcher-only' $null $null -NoOldManager
    Remove-RenamedServerExes $legacy $legacyStage
    if ((Get-LegacyExes $legacy) -cne '') {
        throw 'The old launcher stayed with no old manager left to need it.'
    }

    $script:FixtureLaunchers = @('ServerGUI.exe')
    $missingRelease = $renamedRelease.PSObject.Copy()
    $missingRelease.incremental = $renamedRelease.incremental.PSObject.Copy()
    $missingRelease.incremental.update = $renamedRelease.incremental.update.PSObject.Copy()
    $missingRelease.incremental.update.sha256 = '4' * 64
    $missingRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('4' * 64) + '/server-update.7z'
    $server = New-ServerScenario 'missing-launcher-server' $renamedRelease @('ServerTUI.exe', 'ServerGUI.exe')
    $beforeMissing = Get-ScenarioMarker $server
    $missingMessage = $null
    try { Install-Server $missingRelease $server 'unused.exe' } catch { $missingMessage = $_.Exception.Message }
    if ($missingMessage -cne 'The server update is missing ServerTUI.exe or BannerlordCoopServer.exe.' -or
        (Get-ScenarioMarker $server) -cne $beforeMissing -or @(Get-InstallationSupportLines $missingMessage) -match 'GoodbyeDPI') {
        throw 'An incremental update without Server TUI was not refused before it changed the install.'
    }
    $missingStage = Join-Path $installRoot 'missing-launcher-stage'
    Expand-SevenZipArchive 'unused.exe' 'unused.7z' $missingStage
    $missingMessage = $null
    try { Assert-ServerStage $missingStage } catch { $missingMessage = $_.Exception.Message }
    if ($missingMessage -cne 'The server release is missing ServerTUI.exe or BannerlordCoopServer.exe.') {
        throw 'A server release without Server TUI passed the stage check.'
    }

    # A release from before the rename replaces the newer build's exes, and the server starting during the download
    # stops it before anything changes.
    $script:FixtureLaunchers = @('BannerlordCoopServer.exe')
    $script:FixtureRevision = 'third'
    $olderRelease = $renamedRelease.PSObject.Copy()
    $olderRelease.incremental = $renamedRelease.incremental.PSObject.Copy()
    $olderRelease.incremental.update = $renamedRelease.incremental.update.PSObject.Copy()
    $olderRelease.incremental.update.sha256 = '3' * 64
    $olderRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('3' * 64) + '/server-update.7z'
    $server = New-ServerScenario 'started-server' $renamedRelease @('ServerTUI.exe', 'ServerGUI.exe')
    $beforeStarted = Get-ScenarioMarker $server
    $probeFolder = Join-Path $server 'probe'
    New-Item -ItemType Directory -Path $probeFolder -Force | Out-Null
    $probeExe = Join-Path $probeFolder 'probe.exe'
    Microsoft.PowerShell.Management\Copy-Item -LiteralPath (Join-Path $env:SystemRoot 'System32\PING.EXE') -Destination $probeExe
    $script:Probe = $null
    function Get-Archive {
        param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
        if ($Label -eq 'dedicated server update' -and $null -eq $script:Probe) {
            $script:Probe = Start-Process -FilePath $probeExe -ArgumentList '-n', '60', '127.0.0.1' -WindowStyle Hidden -PassThru
        }
        New-Item -ItemType File -Path $Destination -Force | Out-Null
    }
    $startedMessage = $null
    try {
        try { Install-Server $olderRelease $server 'unused.exe' } catch { $startedMessage = $_.Exception.Message }
    } finally {
        if ($script:Probe) { Stop-Process -Id $script:Probe.Id -Force -ErrorAction SilentlyContinue; $script:Probe.WaitForExit() }
    }
    if ($startedMessage -cne 'The dedicated server or its manager is running. Close Server TUI and Server GUI before installing an update.' -or
        (Get-ScenarioMarker $server) -cne $beforeStarted -or
        -not (Test-Path -LiteralPath (Join-Path $server 'ServerTUI.exe'))) {
        throw "A server that started during the download did not stop the update before it changed anything: $startedMessage"
    }
    Remove-Item -LiteralPath $probeFolder -Recurse -Force
    function Get-Archive {
        param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
        New-Item -ItemType File -Path $Destination -Force | Out-Null
    }
    $server = New-ServerScenario 'older-release-server' $renamedRelease @('ServerTUI.exe', 'ServerGUI.exe')
    Install-Server $olderRelease $server 'unused.exe'
    if ((Get-ServerInstallState $server).updateSha256 -ne ('3' * 64) -or
        (Get-ServerExecutableName $server) -cne 'BannerlordCoopServer.exe' -or
        (Get-Content -LiteralPath (Join-Path $server 'BannerlordCoopServer.exe') -Raw).Trim() -cne 'BannerlordCoopServer.exe third' -or
        (Test-Path -LiteralPath (Join-Path $server 'ServerGUI.exe'))) {
        throw 'A release from before the rename kept the newer ServerTUI.exe or ServerGUI.exe, or lost its own launcher.'
    }

    # Ctrl+C skips catch blocks and runs finally blocks; a labelled break unwinds the installer the same way.
    $script:FixtureLaunchers = @('ServerTUI.exe', 'ServerGUI.exe')
    $interruptedRelease = $olderRelease.PSObject.Copy()
    $interruptedRelease.incremental = $olderRelease.incremental.PSObject.Copy()
    $interruptedRelease.incremental.update = $olderRelease.incremental.update.PSObject.Copy()
    $interruptedRelease.incremental.update.sha256 = '2' * 64
    $interruptedRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('2' * 64) + '/server-update.7z'
    $server = New-ServerScenario 'interrupted-server' $olderRelease
    $beforeInterrupt = Get-ScenarioMarker $server
    $script:HostLines = @()
    function Write-Host {
        param([object]$Object, [object]$ForegroundColor)
        $script:HostLines += [string]$Object
    }
    function Copy-Item {
        param([string]$LiteralPath, [string]$Destination, [switch]$Recurse, [switch]$Force)
        if ($LiteralPath -like '*\update-stage\ffmpeg.dll') { break interrupt }
        Microsoft.PowerShell.Management\Copy-Item -LiteralPath $LiteralPath -Destination $Destination -Recurse:$Recurse -Force:$Force
    }
    :interrupt foreach ($once in 1) { Install-Server $interruptedRelease $server 'unused.exe' }
    Remove-Item -LiteralPath Function:\Copy-Item, Function:\Write-Host
    $interruptLine = @($script:HostLines | Where-Object { $_ -like 'The server update stopped part way.*' }) | Select-Object -First 1
    $kept = if ($interruptLine -match 'kept in (.+)\. Copy them back') { $Matches[1] } else { $null }
    if ($null -eq $kept -or
        -not (Test-Path -LiteralPath (Join-Path $kept 'release-info.txt') -PathType Leaf) -or
        (Get-ScenarioMarker $server) -cne $beforeInterrupt -or (Get-InstallerWorkspaces).Count -ne 0) {
        throw "An update stopped part way did not keep and name its rollback copy: $($script:HostLines -join ' | ')"
    }
    if ($kept) { Remove-Item -LiteralPath $kept -Recurse -Force }

    # Another installer holding the server folder's lock keeps this one out.
    $server = New-ServerScenario 'held-lock-server' $olderRelease
    $beforeLock = Get-ScenarioMarker $server
    $heldLock = [IO.File]::Open((Join-Path $installRoot '.held-lock-server.installer-lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    $lockMessage = $null
    try { Install-Server $interruptedRelease $server 'unused.exe' } catch { $lockMessage = $_.Exception.Message } finally { $heldLock.Dispose() }
    if ($lockMessage -notlike "Another installer is already changing $server. Let it finish*" -or
        (Get-ScenarioMarker $server) -cne $beforeLock) {
        throw "A second installer did not stop at the server folder's lock: $lockMessage"
    }

    # A lock that can't be created for any other reason says so instead of blaming another installer.
    $lockFolder = Join-Path $installRoot '.locked-server.installer-lock'
    New-Item -ItemType Directory -Path $lockFolder -Force | Out-Null
    $lockMessage = $null
    try { Install-Server $interruptedRelease (Join-Path $installRoot 'locked-server') 'unused.exe' } catch { $lockMessage = $_.Exception.Message }
    if ($lockMessage -notlike "Could not create the installer lock $lockFolder. *") {
        throw "A lock that could not be created was reported as another installer: $lockMessage"
    }

    # An install that did not finish left the server, saves included, only in the previous install, beside a server
    # folder that holds no whole server. Neither folder may change.
    $stranded = Join-Path $installRoot 'stranded-server'
    $strandedFull = $validManifest.server.PSObject.Copy()
    $strandedFull.incremental = $null
    New-Item -ItemType Directory -Path "$stranded.previous\server-data\Game Saves" -Force | Out-Null
    Set-Content -LiteralPath "$stranded.previous\server-data\Game Saves\my-save.sav" -Value 'my save'
    $incompleteServers = [ordered]@{
        'missing' = $null
        'empty' = @{}
        'empty launcher and marker' = @{ 'ServerTUI.exe' = ''; '.bannerlordcoop-install.json' = '{}' }
        'no engine' = @{ 'ServerTUI.exe' = 'server'; '.bannerlordcoop-install.json' = '{}' }
        'empty launcher beside a whole engine' = @{
            'ServerTUI.exe' = ''
            'engine\bin\Win64_Shipping_Server\TaleWorlds.Starter.DotNetCore.dll' = 'engine'
            'engine\Modules\Native\SubModule.xml' = 'native'
            'engine\Modules\Coop\SubModule.xml' = 'coop'
            'engine\Modules\Coop\bin\Win64_Shipping_Server\Coop.Core.dll' = 'coop dll'
            'engine\Modules\DedicatedServer.Windows\SubModule.xml' = 'server module'
            'engine\Modules\DedicatedServer.Windows\bin\Win64_Shipping_Server\DedicatedServer.Windows.dll' = 'server dll'
        }
    }
    foreach ($case in $incompleteServers.GetEnumerator()) {
        Remove-Item -LiteralPath $stranded -Recurse -Force -ErrorAction SilentlyContinue
        if ($null -ne $case.Value) {
            New-Item -ItemType Directory -Path $stranded -Force | Out-Null
            foreach ($file in $case.Value.GetEnumerator()) {
                $filePath = Join-Path $stranded $file.Key
                New-Item -ItemType Directory -Path (Split-Path -Parent $filePath) -Force | Out-Null
                [IO.File]::WriteAllText($filePath, $file.Value)
            }
        }
        $expected = if ($null -eq $case.Value) {
            "The server folder $stranded is missing, but an earlier install left your previous server at $stranded.previous.*"
        } else {
            "The server folder $stranded holds no complete server, and an earlier install left your previous server at $stranded.previous.*"
        }
        # Both the nightly and the create build (full archive) path stop the same way.
        foreach ($strandedRelease in @($validManifest.server, $strandedFull)) {
            $strandedMessage = $null
            try { Install-Server $strandedRelease $stranded 'unused.exe' } catch { $strandedMessage = $_.Exception.Message }
            $left = if (Test-Path -LiteralPath $stranded) {
                @(Get-ChildItem -LiteralPath $stranded -Force -Recurse -File | ForEach-Object { $_.FullName.Substring($stranded.Length + 1) } | Sort-Object) -join ','
            } else { $null }
            $before = if ($null -ne $case.Value) { @($case.Value.Keys | Sort-Object) -join ',' } else { $null }
            if ($strandedMessage -notlike $expected -or $left -cne $before -or
                (Get-Content -LiteralPath "$stranded.previous\server-data\Game Saves\my-save.sav" -Raw).Trim() -cne 'my save') {
                $path = if ($null -eq $strandedRelease.incremental) { 'full archive' } else { 'nightly' }
                throw "A $path install beside a server folder that is $($case.Key) did not stop with both folders unchanged: $strandedMessage"
            }
        }
    }

    # The saves of a previous install the server folder lacks byte for byte move into server-data\recovered-* before the copy
    # is cleared, so even a server that only looks whole never loses them.
    $newBaseRelease = $validManifest.server.PSObject.Copy()
    $newBaseRelease.incremental = $validManifest.server.incremental.PSObject.Copy()
    $newBaseRelease.incremental.baseFingerprint = 'c' * 64
    $newBaseRelease.incremental.compatibleBaseFingerprints = @()
    function New-PreviousInstall {
        param([string]$Server, [hashtable]$Saves)
        New-Item -ItemType Directory -Path "$Server.previous\server-data\Game Saves" -Force | Out-Null
        foreach ($save in $Saves.GetEnumerator()) {
            [IO.File]::WriteAllText("$Server.previous\server-data\Game Saves\$($save.Key)", $save.Value)
        }
    }
    function Get-RecoveredSaves {
        param([string]$Server)
        return @(Get-ChildItem -Path (Join-Path $Server 'server-data\recovered-*\Game Saves\*') -File -ErrorAction SilentlyContinue |
            ForEach-Object { [IO.File]::ReadAllText($_.FullName) } | Sort-Object)
    }

    $keptServer = Join-Path $installRoot 'kept-server'
    Install-Server $validManifest.server $keptServer 'unused.exe'
    [IO.File]::WriteAllText((Join-Path $keptServer 'server-data\Game Saves\my-save.sav'), 'my save')
    [IO.File]::WriteAllText((Join-Path $keptServer 'server-data\Game Saves\changed.sav'), 'new changed')
    $keptState = Get-Content -LiteralPath (Join-Path $keptServer '.bannerlordcoop-install.json') -Raw
    New-PreviousInstall $keptServer @{ 'my-save.sav' = 'my save'; 'old-save.sav' = 'old save'; 'changed.sav' = 'old changed' }
    Install-Server $newBaseRelease $keptServer 'unused.exe'
    # The saves it lacks or holds with other bytes come along; the one it has byte for byte does not.
    if ((@(Get-RecoveredSaves $keptServer) -join ',') -cne 'old changed,old save' -or
        [IO.File]::ReadAllText((Join-Path $keptServer 'server-data\Game Saves\changed.sav')) -cne 'new changed' -or
        (Get-Content -LiteralPath "$keptServer.previous\.bannerlordcoop-install.json" -Raw) -cne $keptState -or
        [IO.File]::ReadAllText((Join-Path $keptServer 'server-data\Game Saves\my-save.sav')) -cne 'my save') {
        throw 'A whole server beside a previous install did not install, or did not keep only the saves it lacked.'
    }

    $lookalike = Join-Path $installRoot 'lookalike-server'
    $lookalikeFiles = @{ 'ServerTUI.exe' = 'server'; '.bannerlordcoop-install.json' = '{}' }
    foreach ($engineFile in @($incompleteServers['empty launcher beside a whole engine'].Keys | Where-Object { $_ -like 'engine\*' })) {
        $lookalikeFiles[$engineFile] = 'engine file'
    }
    foreach ($file in $lookalikeFiles.GetEnumerator()) {
        $filePath = Join-Path $lookalike $file.Key
        New-Item -ItemType Directory -Path (Split-Path -Parent $filePath) -Force | Out-Null
        [IO.File]::WriteAllText($filePath, $file.Value)
    }
    New-PreviousInstall $lookalike @{ 'only-save.sav' = 'only save' }
    Install-Server $validManifest.server $lookalike 'unused.exe'
    if ((@(Get-RecoveredSaves $lookalike) -join ',') -cne 'only save') {
        throw 'A server that only looks whole lost the only save in its previous install.'
    }

    $heldSave = New-ServerScenario 'held-save-server'
    $heldState = Get-ScenarioMarker $heldSave
    [IO.File]::WriteAllText("$heldSave\server-data\Game Saves\locked.sav", 'current')
    New-PreviousInstall $heldSave @{ 'locked.sav' = 'locked'; 'another.sav' = 'unique' }
    $realMove = ${function:Move-ServerDirectory}
    $script:LockedSave = $null
    function Move-ServerDirectory {
        param([string]$Source, [string]$Destination)
        & $realMove $Source $Destination
        if ($Source -eq "$heldSave.previous\server-data") {
            $script:LockedSave = [IO.File]::Open("$Destination\Game Saves\locked.sav", 'Open', 'Read', 'None')
        }
    }
    $keepMessage = $null
    try { Install-Server $newBaseRelease $heldSave 'unused.exe' } catch { $keepMessage = $_.Exception.Message } finally {
        if ($script:LockedSave) { $script:LockedSave.Dispose() }
        Set-Item -LiteralPath Function:\Move-ServerDirectory -Value $realMove
    }
    if ($keepMessage -notlike "Could not finish keeping the saves from the previous install at $heldSave.previous. The moved saves are in *" -or
        (Test-ServerPathEntry "$heldSave.previous\server-data") -or
        (@(Get-RecoveredSaves $heldSave) -join ',') -cne 'locked,unique' -or
        (Get-ScenarioMarker $heldSave) -cne $heldState) {
        throw "Saves could not be read after the move and were not kept: $keepMessage"
    }

    # A live junction appears as soon as the saves move.
    $aliasServer = New-ServerScenario 'recovery-junction-server'
    $aliasState = Get-ScenarioMarker $aliasServer
    New-PreviousInstall $aliasServer @{ 'only.sav' = 'only' }
    New-Item -ItemType Directory -Path "$aliasServer.previous\server-data\Alias" -Force | Out-Null
    [IO.File]::WriteAllText("$aliasServer.previous\server-data\Alias\sole.sav", 'only via junction')
    $aliasPath = "$aliasServer\server-data\Alias"
    function Move-ServerDirectory {
        param([string]$Source, [string]$Destination)
        & $realMove $Source $Destination
        if ($Source -eq "$aliasServer.previous\server-data") {
            New-Item -ItemType Junction -Path $aliasPath -Target "$Destination\Alias" | Out-Null
        }
    }
    $aliasMessage = $null
    try { Install-Server $newBaseRelease $aliasServer 'unused.exe' } catch { $aliasMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Move-ServerDirectory -Value $realMove
        if (Test-ServerPathEntry $aliasPath) { [IO.Directory]::Delete($aliasPath) }
    }
    $aliasRecovered = @(Get-ChildItem -LiteralPath "$aliasServer\server-data" -Directory -Filter 'recovered-*')
    if ($aliasRecovered.Count -ne 1 -or
        $aliasMessage -notlike "*The moved saves are in $($aliasRecovered[0].FullName). A linked path appeared*$aliasPath.*" -or
        [IO.File]::ReadAllText("$($aliasRecovered[0].FullName)\Alias\sole.sav") -cne 'only via junction' -or
        (@(Get-RecoveredSaves $aliasServer) -join ',') -cne 'only' -or (Get-ScenarioMarker $aliasServer) -cne $aliasState) {
        throw "Recovery followed a junction to the only copy of a save. $aliasMessage"
    }

    $hardLinkServer = New-ServerScenario 'recovery-hard-link-server'
    New-PreviousInstall $hardLinkServer @{ 'only.sav' = 'only' }
    $liveHardLink = "$hardLinkServer\server-data\Game Saves\only.sav"
    New-Item -ItemType HardLink -Path $liveHardLink -Target "$hardLinkServer.previous\server-data\Game Saves\only.sav" | Out-Null
    Install-Server $newBaseRelease $hardLinkServer 'unused.exe'
    if ((@(Get-RecoveredSaves $hardLinkServer) -join ',') -cne 'only' -or
        [IO.File]::ReadAllText($liveHardLink) -cne 'only') {
        throw 'Recovery pruned a save whose live path was a hard link to the same file.'
    }

    $crossVolume = New-ServerScenario 'cross-volume-server'
    $crossVolumeState = Get-ScenarioMarker $crossVolume
    New-PreviousInstall $crossVolume @{ 'only.sav' = 'only' }
    function Move-ServerDirectory {
        param([string]$Source, [string]$Destination)
        if ($Source -eq "$crossVolume.previous\server-data") { throw [ComponentModel.Win32Exception]::new(17) }
        & $realMove $Source $Destination
    }
    $crossVolumeMessage = $null
    try { Install-Server $newBaseRelease $crossVolume 'unused.exe' } catch { $crossVolumeMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Move-ServerDirectory -Value $realMove
    }
    $moveError = [ComponentModel.Win32Exception]::new(17).Message
    if ($crossVolumeMessage -notlike "Could not move the saves from the previous install at $crossVolume.previous*$moveError" -or
        [IO.File]::ReadAllText("$crossVolume.previous\server-data\Game Saves\only.sav") -cne 'only' -or
        @(Get-RecoveredSaves $crossVolume).Count -ne 0 -or (Get-ScenarioMarker $crossVolume) -cne $crossVolumeState) {
        throw "A cross volume recovery changed the install or lost the save: $crossVolumeMessage"
    }

    $collision = New-ServerScenario 'recovery-collision-server'
    $baseName = 'recovered-20261201-120000'
    $existing = "$collision\server-data\$baseName\Game Saves"
    New-Item -ItemType Directory -Path $existing -Force | Out-Null
    [IO.File]::WriteAllText("$existing\only.sav", 'first')
    New-PreviousInstall $collision @{ 'only.sav' = 'second' }
    function Get-Date {
        param($Format)
        if ($Format -eq 'yyyyMMdd-HHmmss') { return '20261201-120000' }
        Microsoft.PowerShell.Utility\Get-Date @PSBoundParameters
    }
    try { Install-Server $newBaseRelease $collision 'unused.exe' } finally {
        Remove-Item -LiteralPath Function:\Get-Date
    }
    if ([IO.File]::ReadAllText("$existing\only.sav") -cne 'first' -or
        [IO.File]::ReadAllText("$collision\server-data\$baseName.1\Game Saves\only.sav") -cne 'second') {
        throw 'A recovery folder collision did not keep both saves.'
    }

    $duplicates = New-ServerScenario 'duplicate-saves-server'
    [IO.File]::WriteAllText("$duplicates\server-data\Game Saves\same.sav", 'same')
    New-PreviousInstall $duplicates @{ 'same.sav' = 'same' }
    Install-Server $newBaseRelease $duplicates 'unused.exe'
    if (@(Get-ChildItem -LiteralPath "$duplicates\server-data" -Directory -Filter 'recovered-*').Count -ne 0 -or
        [IO.File]::ReadAllText("$duplicates\server-data\Game Saves\same.sav") -cne 'same') {
        throw 'A duplicate only recovery kept an empty recovery folder.'
    }

    # A same base update changes the server in place and leaves a previous install alone.
    $inPlace = Join-Path $installRoot 'in-place-server'
    Install-Server $validManifest.server $inPlace 'unused.exe'
    New-PreviousInstall $inPlace @{ 'old-save.sav' = 'old save' }
    $inPlaceRelease = $validManifest.server.PSObject.Copy()
    $inPlaceRelease.incremental = $validManifest.server.incremental.PSObject.Copy()
    $inPlaceRelease.incremental.update = $validManifest.server.incremental.update.PSObject.Copy()
    $inPlaceRelease.incremental.update.sha256 = '1' * 64
    $inPlaceRelease.incremental.update.publicUrl = 'https://nightly.bannerlordcoop.com/v1/artifacts/nightly/windows/updates/' + ('a' * 40) + '/' + ('1' * 40) + '/' + ('1' * 64) + '/server-update.7z'
    Install-Server $inPlaceRelease $inPlace 'unused.exe'
    if ((Get-ServerInstallState $inPlace).updateSha256 -ne ('1' * 64) -or
        [IO.File]::ReadAllText("$inPlace.previous\server-data\Game Saves\old-save.sav") -cne 'old save' -or
        @(Get-RecoveredSaves $inPlace).Count -ne 0) {
        throw 'A same base update beside a previous install did not leave the copy alone.'
    }

    # A junction or symbolic link anywhere in the server's server-data or in .previous stops the install before any
    # download, with the server, .previous and every save as they were. Links are never followed.
    function Get-TreeSnapshot {
        param([string]$Root)
        if (-not (Test-ServerPathEntry $Root)) { return '' }
        $rootItem = Get-Item -LiteralPath $Root -Force
        if (Test-ServerLink $rootItem) { return "link:$([string]@($rootItem.Target)[0])" }
        $tree = Get-ServerDataTree $Root
        return (@(@($tree.Files | ForEach-Object { "$($_.Relative)=$([Convert]::ToBase64String([IO.File]::ReadAllBytes($_.Path)))" }) +
            @($tree.Links | ForEach-Object { "link:$_" })) | Sort-Object) -join ','
    }
    function Assert-LinkedSavesStop {
        param([string]$Server, [string]$Link)
        $before = (Get-TreeSnapshot $Server) + '|' + (Get-TreeSnapshot "$Server.previous")
        $script:DownloadedLabels = @()
        $linkMessage = $null
        try { Install-Server $newBaseRelease $Server 'unused.exe' } catch { $linkMessage = $_.Exception.Message }
        $after = (Get-TreeSnapshot $Server) + '|' + (Get-TreeSnapshot "$Server.previous")
        if ($null -eq $linkMessage -or
            -not $linkMessage.StartsWith("The updater won't change a server whose saves folder has linked folders or files, so your saves stay safe.") -or
            -not $linkMessage.Contains($Link) -or $after -cne $before -or $script:DownloadedLabels.Count -ne 0) {
            throw "A server with the link $Link did not stop before anything changed: $linkMessage"
        }
    }
    function Get-Archive {
        param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
        $script:DownloadedLabels += $Label
        New-Item -ItemType File -Path $Destination -Force | Out-Null
    }
    function New-LinkedServer {
        param([string]$Name)
        $linked = Join-Path $installRoot $Name
        Install-Server $validManifest.server $linked 'unused.exe'
        New-Item -ItemType Directory -Path "$linked.previous\server-data" -Force | Out-Null
        return $linked
    }

    $liveLink = New-LinkedServer 'live-link-server'
    $outsideProfiles = Join-Path $installRoot 'outside-profiles'
    New-Item -ItemType Directory -Path $outsideProfiles -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $outsideProfiles 'player.json'), 'player')
    New-Item -ItemType Junction -Path "$liveLink\server-data\Profiles" -Target $outsideProfiles | Out-Null
    Assert-LinkedSavesStop $liveLink "$liveLink\server-data\Profiles"

    $copyLink = New-LinkedServer 'copy-link-server'
    New-Item -ItemType Directory -Path "$copyLink.previous\real-saves" -Force | Out-Null
    [IO.File]::WriteAllText("$copyLink.previous\real-saves\linked.sav", 'linked')
    New-Item -ItemType Junction -Path "$copyLink.previous\server-data\Game Saves" -Target "$copyLink.previous\real-saves" | Out-Null
    Assert-LinkedSavesStop $copyLink "$copyLink.previous\server-data\Game Saves"

    $dataLink = New-LinkedServer 'data-link-server'
    foreach ($data in @((Join-Path $dataLink 'server-data'), "$dataLink.previous\server-data")) {
        $moved = "$data-real"
        Move-Item -LiteralPath $data -Destination $moved
        New-Item -ItemType Junction -Path $data -Target $moved | Out-Null
        try { Assert-LinkedSavesStop $dataLink $data } finally {
            [IO.Directory]::Delete($data)
            Move-Item -LiteralPath $moved -Destination $data
        }
    }

    $danglingServer = New-LinkedServer 'dangling-server'
    New-Item -ItemType Directory -Path "$danglingServer.previous\CampaignArchive" -Force | Out-Null
    [IO.File]::WriteAllText("$danglingServer.previous\CampaignArchive\only.sav", 'only')
    New-Item -ItemType Directory -Path (Join-Path $danglingServer 'CampaignArchive') -Force | Out-Null
    New-Item -ItemType Junction -Path "$danglingServer.previous\server-data\Campaign" -Target (Join-Path $danglingServer 'CampaignArchive') | Out-Null
    Remove-Item -LiteralPath (Join-Path $danglingServer 'CampaignArchive') -Force
    Assert-LinkedSavesStop $danglingServer "$danglingServer.previous\server-data\Campaign"

    $offlineServer = New-LinkedServer 'offline-server'
    Remove-Item -LiteralPath "$offlineServer.previous\server-data" -Recurse -Force
    $usedDrives = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Name.ToUpperInvariant() })
    $freeDrive = @(68..90 | ForEach-Object { ([char]$_).ToString() } | Where-Object { $usedDrives -notcontains $_ }) | Select-Object -Last 1
    $offlineTarget = Join-Path $installRoot 'offline-drive'
    New-Item -ItemType Directory -Path "$offlineTarget\server-data" -Force | Out-Null
    & "$env:SystemRoot\System32\subst.exe" "$($freeDrive):" $offlineTarget
    try {
        New-Item -ItemType Junction -Path "$offlineServer.previous\server-data" -Target "$($freeDrive):\server-data" | Out-Null
    } finally {
        & "$env:SystemRoot\System32\subst.exe" "$($freeDrive):" '/d'
    }
    if (-not (Get-Item -LiteralPath "$offlineServer.previous\server-data" -Force).Target) { throw 'The test could not create a junction to a missing drive.' }
    Assert-LinkedSavesStop $offlineServer "$offlineServer.previous\server-data"

    $brokenCopy = Join-Path $installRoot 'broken-copy-server'
    Install-Server $validManifest.server $brokenCopy 'unused.exe'
    New-Item -ItemType Directory -Path (Join-Path $installRoot 'broken-copy-target') -Force | Out-Null
    New-Item -ItemType Junction -Path "$brokenCopy.previous" -Target (Join-Path $installRoot 'broken-copy-target') | Out-Null
    Remove-Item -LiteralPath (Join-Path $installRoot 'broken-copy-target') -Force
    Assert-LinkedSavesStop $brokenCopy "$brokenCopy.previous"

    # A link that appears during the download stops the install right before .previous is cleared.
    $lateServer = New-LinkedServer 'late-link-server'
    New-Item -ItemType Directory -Path "$lateServer.previous\server-data\Game Saves" -Force | Out-Null
    [IO.File]::WriteAllText("$lateServer.previous\server-data\Game Saves\only.sav", 'only')
    $lateState = Get-Content -LiteralPath (Join-Path $lateServer '.bannerlordcoop-install.json') -Raw
    $lateLink = "$lateServer.previous\server-data\Late"
    function Get-Archive {
        param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
        if ($Label -eq 'dedicated server base' -and -not (Test-ServerPathEntry $lateLink)) {
            New-Item -ItemType Junction -Path $lateLink -Target $installRoot | Out-Null
        }
        New-Item -ItemType File -Path $Destination -Force | Out-Null
    }
    $lateMessage = $null
    try { Install-Server $newBaseRelease $lateServer 'unused.exe' } catch { $lateMessage = $_.Exception.Message }
    if ($null -eq $lateMessage -or -not $lateMessage.Contains($lateLink) -or
        -not $lateMessage.StartsWith("The updater won't change a server whose saves folder has linked folders") -or
        [IO.File]::ReadAllText("$lateServer.previous\server-data\Game Saves\only.sav") -cne 'only' -or
        (Get-Content -LiteralPath (Join-Path $lateServer '.bannerlordcoop-install.json') -Raw) -cne $lateState -or
        @(Get-ChildItem -LiteralPath (Join-Path $lateServer 'server-data') -Directory -Filter 'recovered-*').Count -ne 0) {
        throw "A link made during the download did not stop the install before .previous was cleared: $lateMessage"
    }
    [IO.Directory]::Delete($lateLink)
    function Get-Archive {
        param($Uri, $Destination, $ExpectedBytes, $ExpectedSha256, $Label)
        New-Item -ItemType File -Path $Destination -Force | Out-Null
    }

    # A junction whose ACL denies reading its extended attributes shows no LinkType, but its directory entry still says
    # it is a junction.
    $hiddenLink = New-LinkedServer 'hidden-link-server'
    $hiddenTarget = Join-Path $installRoot 'hidden-target'
    New-Item -ItemType Directory -Path $hiddenTarget -Force | Out-Null
    $hiddenJunction = "$hiddenLink\server-data\Hidden"
    New-Item -ItemType Junction -Path $hiddenJunction -Target $hiddenTarget | Out-Null
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    & "$env:SystemRoot\System32\icacls.exe" $hiddenJunction /deny "${me}:(REA)" | Out-Null
    try {
        if (-not [string]::IsNullOrEmpty([string](Get-Item -LiteralPath $hiddenJunction -Force).LinkType)) {
            throw 'The test could not hide the junction''s LinkType.'
        }
        Assert-LinkedSavesStop $hiddenLink $hiddenJunction
    } finally {
        & "$env:SystemRoot\System32\icacls.exe" $hiddenJunction /remove:d $me | Out-Null
    }

    # A server folder that is a junction to its own .previous would lose its rollback when .previous is cleared.
    $rootLink = Join-Path $installRoot 'root-link-server'
    Install-Server $validManifest.server "$rootLink.previous" 'unused.exe'
    New-Item -ItemType Junction -Path $rootLink -Target "$rootLink.previous" | Out-Null
    Assert-LinkedSavesStop $rootLink $rootLink
    [IO.Directory]::Delete($rootLink)

    # A save that appears in .previous during staging prevents clearing it.
    $realRobocopy = (Get-Item Function:\Invoke-Robocopy).ScriptBlock
    $stagingServer = New-ServerScenario 'staging-previous-save-server'
    New-PreviousInstall $stagingServer @{ 'only.sav' = 'only' }
    $stagingState = Get-ScenarioMarker $stagingServer
    $lateSave = "$stagingServer.previous\server-data\late.sav"
    function Invoke-Robocopy {
        param($Arguments)
        & $realRobocopy -Arguments $Arguments
        if ($Arguments[0] -eq "$stagingServer\server-data") {
            [void][IO.Directory]::CreateDirectory("$stagingServer.previous\server-data")
            [IO.File]::WriteAllText($lateSave, 'late')
        }
    }
    $stagingMessage = $null
    try { Install-Server $newBaseRelease $stagingServer 'unused.exe' } catch { $stagingMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Invoke-Robocopy -Value $realRobocopy
    }
    if ($stagingMessage -notlike "$stagingServer.previous\server-data appeared while the installer worked.*" -or
        (@(Get-RecoveredSaves $stagingServer) -join ',') -cne 'only' -or
        (Get-ScenarioMarker $stagingServer) -cne $stagingState -or [IO.File]::ReadAllText($lateSave) -cne 'late') {
        throw "A save added to the previous install during staging did not stop it from being cleared. $stagingMessage"
    }

    $stagingServer = New-ServerScenario 'staging-changed-previous-server'
    New-PreviousInstall $stagingServer @{ 'only.sav' = 'only' }
    $stagingState = Get-ScenarioMarker $stagingServer
    $lateSave = "$stagingServer.previous\late.sav"
    function Invoke-Robocopy {
        param($Arguments)
        & $realRobocopy -Arguments $Arguments
        if ($Arguments[0] -eq "$stagingServer\server-data") {
            [IO.File]::WriteAllText($lateSave, 'late')
        }
    }
    $stagingMessage = $null
    try { Install-Server $newBaseRelease $stagingServer 'unused.exe' } catch { $stagingMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Invoke-Robocopy -Value $realRobocopy
    }
    if ($stagingMessage -notlike "$stagingServer.previous changed while the installer worked.*" -or
        (@(Get-RecoveredSaves $stagingServer) -join ',') -cne 'only' -or
        (Get-ScenarioMarker $stagingServer) -cne $stagingState -or [IO.File]::ReadAllText($lateSave) -cne 'late') {
        throw "A changed previous install was cleared during staging. $stagingMessage"
    }

    $stagingServer = New-ServerScenario 'staging-live-junction-server'
    New-PreviousInstall $stagingServer @{ 'only.sav' = 'only' }
    [IO.File]::WriteAllText("$stagingServer.previous\backup.txt", 'previous server')
    $stagingState = Get-ScenarioMarker $stagingServer
    $lateLink = "$stagingServer\server-data\Late"
    function Invoke-Robocopy {
        param($Arguments)
        & $realRobocopy -Arguments $Arguments
        if ($Arguments[0] -eq "$stagingServer\server-data") {
            New-Item -ItemType Junction -Path $lateLink -Target $outsideProfiles | Out-Null
        }
    }
    $stagingMessage = $null
    try { Install-Server $newBaseRelease $stagingServer 'unused.exe' } catch { $stagingMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Invoke-Robocopy -Value $realRobocopy
    }
    try {
        if ($stagingMessage -notlike "The updater won't change a server whose saves folder has linked folders or files*Linked: $lateLink" -or
            (Get-ScenarioMarker $stagingServer) -cne $stagingState -or
            (@(Get-RecoveredSaves $stagingServer) -join ',') -cne 'only' -or
            [IO.File]::ReadAllText("$stagingServer.previous\backup.txt") -cne 'previous server' -or
            -not (Test-ServerPathEntry $lateLink)) {
            throw "A junction added to the live saves during staging did not stop the swap. $stagingMessage"
        }
    } finally {
        if (Test-ServerPathEntry $lateLink) { [IO.Directory]::Delete($lateLink) }
    }

    # An attribute that changes without the file changing, such as when OneDrive brings an online only file down, is
    # not a change.
    $flipServer = New-LinkedServer 'attribute-flip-server'
    New-Item -ItemType Directory -Path "$flipServer.previous\server-data\Game Saves" -Force | Out-Null
    [IO.File]::WriteAllText("$flipServer.previous\server-data\Game Saves\only.sav", 'only')
    function Invoke-Robocopy {
        param($Arguments)
        $flipped = Get-ChildItem -Path "$flipServer\server-data\recovered-*\Game Saves\only.sav" -File
        $flipped.Attributes = $flipped.Attributes -bxor [IO.FileAttributes]::Archive
        & $realRobocopy -Arguments $Arguments
    }
    try { Install-Server $newBaseRelease $flipServer 'unused.exe' } finally {
        Set-Item -LiteralPath Function:\Invoke-Robocopy -Value $realRobocopy
    }
    if ((@(Get-RecoveredSaves $flipServer) -join ',') -cne 'only') {
        throw 'An attribute change in .previous during staging stopped the install, or its save was not kept.'
    }

    # A .previous whose server-data is a file is not a folder of saves, so the install stops and keeps it.
    $fileData = New-LinkedServer 'file-data-server'
    Remove-Item -LiteralPath "$fileData.previous\server-data" -Recurse -Force
    [IO.File]::WriteAllText("$fileData.previous\server-data", 'not a folder')
    $fileDataMessage = $null
    try { Install-Server $newBaseRelease $fileData 'unused.exe' } catch { $fileDataMessage = $_.Exception.Message }
    if ($fileDataMessage -notlike '*server-data is not a folder*' -or
        [IO.File]::ReadAllText("$fileData.previous\server-data") -cne 'not a folder') {
        throw "A .previous whose server-data is a file was not kept: $fileDataMessage"
    }

    # A .previous that can't be read stops the install with the real cause, whatever the language of Windows.
    $unreadable = New-LinkedServer 'unreadable-copy-server'
    $lockedFolder = "$unreadable.previous\server-data\Locked"
    New-Item -ItemType Directory -Path $lockedFolder -Force | Out-Null
    & "$env:SystemRoot\System32\icacls.exe" $lockedFolder /deny "${me}:(RD)" | Out-Null
    try {
        $listMessage = $null
        try { Get-ChildItem -LiteralPath $lockedFolder -Force -ErrorAction Stop | Out-Null } catch { $listMessage = $_.Exception.Message }
        $readMessage = $null
        try { Install-Server $newBaseRelease $unreadable 'unused.exe' } catch { $readMessage = $_.Exception.Message }
    } finally {
        & "$env:SystemRoot\System32\icacls.exe" $lockedFolder /remove:d $me | Out-Null
    }
    if ([string]::IsNullOrEmpty($listMessage)) { throw 'The test could not lock the folder against listing.' }
    if ($null -eq $readMessage -or
        -not $readMessage.StartsWith("Could not check $unreadable and $unreadable.previous for linked folders. The install stopped before replacing the server or clearing the previous install. ") -or
        -not $readMessage.Contains($listMessage)) {
        throw "A .previous that could not be read did not name the real cause: $readMessage"
    }

    # When both are installed, a server with linked saves stops the install before the client changes.
    $bothServer = New-LinkedServer 'both-server'
    New-Item -ItemType Junction -Path "$bothServer\server-data\Profiles" -Target $outsideProfiles | Out-Null
    $stubbed = [ordered]@{
        'Get-InstallerPin' = { $null }
        'Read-InstallChoice' = { 'Both' }
        'Get-NightlyAccessToken' = { 'token' }
        'Get-ReleaseManifest' = { $validManifest }
        'Get-NightlyDisplayDate' = { 'today' }
        'Select-ClientModulesPath' = { Join-Path $installRoot 'both-modules' }
        'Select-ServerPath' = { $bothServer }
        'Read-YesNo' = { $true }
        'Assert-ClientUnlocked' = { }
        'Get-SevenZip' = { 'unused.exe' }
        'Install-Client' = { $script:ClientInstalled = $true }
        'Show-InstallationComplete' = { }
    }
    $originals = @{}
    foreach ($stub in $stubbed.GetEnumerator()) {
        $originals[$stub.Key] = (Get-Item -LiteralPath "Function:\$($stub.Key)").ScriptBlock
        Set-Item -LiteralPath "Function:\$($stub.Key)" -Value $stub.Value
    }
    $script:ClientInstalled = $false
    $bothMessage = $null
    try { Invoke-BannerlordCoopInstaller } catch { $bothMessage = $_.Exception.Message } finally {
        foreach ($stub in $stubbed.GetEnumerator()) { Set-Item -LiteralPath "Function:\$($stub.Key)" -Value $originals[$stub.Key] }
    }
    if ($script:ClientInstalled -or $null -eq $bothMessage -or
        -not $bothMessage.StartsWith("The updater won't change a server whose saves folder has linked folders or files")) {
        throw "A server with linked saves did not stop the install before the client changed: $bothMessage"
    }

    # Only junctions and symbolic links are links. An app alias is another kind of reparse point and stays a plain file.
    # A reparse point that PowerShell reports with no LinkType, so never a junction or symbolic link standing in.
    $alias = @(Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps') -File -Force -ErrorAction SilentlyContinue |
        Where-Object { ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and [string]::IsNullOrEmpty([string]$_.LinkType) }) | Select-Object -First 1
    if ($null -eq $alias) {
        Write-Host 'No app alias on this PC; skipping the app alias check.' -ForegroundColor Yellow
    } elseif (Test-ServerLink $alias) {
        throw "An app alias was treated as a link: $($alias.FullName)"
    }


    # A new base keeps the client modules players added.
    $script:FixtureLaunchers = @('ServerTUI.exe', 'ServerGUI.exe')
    $customServer = Join-Path $installRoot 'custom-server'
    New-Item -ItemType Directory -Path (Join-Path $customServer 'ClientModules\MyCustomMod') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $customServer 'ClientModules\MyCustomMod\SubModule.xml') -Value 'my mod'
    Set-Content -LiteralPath (Join-Path $customServer 'BannerlordCoopServer.exe') -Value 'old launcher'
    Install-Server $validManifest.server $customServer 'unused.exe'
    if (-not (Test-Path -LiteralPath (Join-Path $customServer 'ServerTUI.exe')) -or
        -not (Test-Path -LiteralPath (Join-Path $customServer 'ClientModules\MyCustomMod\SubModule.xml')) -or
        (Get-Content -LiteralPath (Join-Path $customServer 'ClientModules\MyCustomMod\SubModule.xml') -Raw).Trim() -cne 'my mod' -or
        -not (Test-Path -LiteralPath (Join-Path $customServer 'ClientModules\CoodszImageExporter\SubModule.xml'))) {
        throw 'An install with a new base lost the client modules players added.'
    }

    $script:FixtureLaunchers = @('ServerTUI.exe', 'ServerGUI.exe')
    $fullRelease = $validManifest.server.PSObject.Copy()
    $fullRelease.incremental = $null
    $fullServer = Join-Path $installRoot 'full-server'
    New-Item -ItemType Directory -Path $fullServer -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $fullServer 'BannerlordCoopServer.exe') -Value 'old launcher'
    Set-Content -LiteralPath (Join-Path $fullServer 'BannerlordCoopServerManager.exe') -Value 'old manager'
    Install-Server $fullRelease $fullServer 'unused.exe'
    if (-not (Test-Path -LiteralPath (Join-Path $fullServer 'ServerTUI.exe') -PathType Leaf) -or
        -not (Test-Path -LiteralPath (Join-Path $fullServer 'ServerGUI.exe') -PathType Leaf)) {
        throw 'A full server archive that ships ServerTUI.exe was not installed.'
    }
    if ((Test-Path -LiteralPath (Join-Path $fullServer 'BannerlordCoopServer.exe')) -or
        (Test-Path -LiteralPath (Join-Path $fullServer 'BannerlordCoopServerManager.exe'))) {
        throw 'A full server archive copied over an old install left the exes it renamed.'
    }
    $script:FixtureLaunchers = @('BannerlordCoopServer.exe')
    Install-Server $fullRelease $fullServer 'unused.exe'
    if ((Get-ServerExecutableName $fullServer) -cne 'BannerlordCoopServer.exe' -or
        (Test-Path -LiteralPath (Join-Path $fullServer 'ServerGUI.exe'))) {
        throw 'A full archive from before the rename left the newer ServerTUI.exe or ServerGUI.exe in charge.'
    }

    # A full archive copied over an install keeps the client modules players added, and drops the nightly marker
    # before it changes live files, so a copy that stops part way never passes for that nightly.
    New-Item -ItemType Directory -Path (Join-Path $fullServer 'ClientModules\MyCustomMod') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $fullServer 'ClientModules\MyCustomMod\SubModule.xml') -Value 'my mod'
    Install-Server $fullRelease $fullServer 'unused.exe'
    if (-not (Test-Path -LiteralPath (Join-Path $fullServer 'ClientModules\MyCustomMod\SubModule.xml'))) {
        throw 'A full archive install lost the client modules players added.'
    }
    Set-Content -LiteralPath (Join-Path $fullServer '.bannerlordcoop-install.json') -Value '{}'
    $realRobocopy = ${function:Invoke-Robocopy}
    function Invoke-Robocopy {
        param($Arguments)
        throw 'Simulated copy failure.'
    }
    $copyMessage = $null
    try { Install-Server $fullRelease $fullServer 'unused.exe' } catch { $copyMessage = $_.Exception.Message }
    Set-Item -LiteralPath Function:\Invoke-Robocopy -Value $realRobocopy
    if ($copyMessage -cne 'Simulated copy failure.' -or
        (Test-Path -LiteralPath (Join-Path $fullServer '.bannerlordcoop-install.json'))) {
        throw 'A full archive that stopped part way kept the nightly marker of the install it changed.'
    }

    # A stage move that fails before it changes anything puts the old install back.
    $swapServer = Join-Path $installRoot 'swap-server'
    Install-Server $validManifest.server $swapServer 'unused.exe'
    $swapState = Get-Content -LiteralPath (Join-Path $swapServer '.bannerlordcoop-install.json') -Raw
    $swapRelease = $validManifest.server.PSObject.Copy()
    $swapRelease.incremental = $validManifest.server.incremental.PSObject.Copy()
    $swapRelease.incremental.baseFingerprint = 'f' * 64
    $swapRelease.incremental.compatibleBaseFingerprints = @()
    function Move-ServerDirectory {
        param([string]$Source, [string]$Destination)
        if ($Source -like '*\complete-stage') { throw 'Simulated move failure.' }
        & $realMove $Source $Destination
    }
    $swapMessage = $null
    try { Install-Server $swapRelease $swapServer 'unused.exe' } catch { $swapMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Move-ServerDirectory -Value $realMove
    }
    if ($swapMessage -cne 'Simulated move failure.' -or
        (Get-Content -LiteralPath (Join-Path $swapServer '.bannerlordcoop-install.json') -Raw) -cne $swapState -or
        (Test-Path -LiteralPath "$swapServer.previous")) {
        throw "A stage move that failed did not put the old install back: $swapMessage"
    }

    # An empty server path created after the restore check must stay empty.
    $rollbackRace = New-ServerScenario 'rollback-destination-race'
    $rollbackRaceState = Get-ScenarioMarker $rollbackRace
    $rollbackSave = 'server-data\Game Saves\only.sav'
    [IO.File]::WriteAllText("$rollbackRace\$rollbackSave", 'only')
    $realEntry = (Get-Item Function:\Test-ServerPathEntry).ScriptBlock
    $script:RestorePending = $false
    function Move-ServerDirectory {
        param([string]$Source, [string]$Destination)
        if ($Source -like '*\complete-stage') {
            $script:RestorePending = $true
            throw 'Simulated move failure.'
        }
        & $realMove $Source $Destination
    }
    function Test-ServerPathEntry {
        param([string]$Path)
        $found = & $realEntry $Path
        if ($script:RestorePending -and $Path -eq $rollbackRace -and -not $found) {
            [void][IO.Directory]::CreateDirectory($Path)
            $script:RestorePending = $false
        }
        return $found
    }
    $rollbackMessage = $null
    try { Install-Server $swapRelease $rollbackRace 'unused.exe' } catch { $rollbackMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Move-ServerDirectory -Value $realMove
        Set-Item -LiteralPath Function:\Test-ServerPathEntry -Value $realEntry
    }
    if ($script:RestorePending -or $rollbackMessage -notlike "*It is kept at $rollbackRace.previous.*Simulated move failure.*" -or
        @(Get-ChildItem -LiteralPath $rollbackRace -Force).Count -ne 0 -or
        (Get-ScenarioMarker "$rollbackRace.previous") -cne $rollbackRaceState -or
        [IO.File]::ReadAllText("$rollbackRace.previous\$rollbackSave") -cne 'only') {
        throw "Rollback moved the previous install into a folder it did not create. $rollbackMessage"
    }

    # Something that takes the server folder's place mid swap stops the install instead of taking the stage inside it.
    $raceRelease = $validManifest.server.PSObject.Copy()
    $raceRelease.incremental = $validManifest.server.incremental.PSObject.Copy()
    $raceRelease.incremental.baseFingerprint = 'f' * 64
    $raceRelease.incremental.compatibleBaseFingerprints = @()
    function Move-ServerDirectory {
        param([string]$Source, [string]$Destination)
        & $realMove $Source $Destination
        if ($Destination -like '*.previous') { New-Item -ItemType Directory -Path (Join-Path $Source 'intruder') -Force | Out-Null }
    }
    $raceMessage = $null
    try { Install-Server $raceRelease $customServer 'unused.exe' } catch { $raceMessage = $_.Exception.Message } finally {
        Set-Item -LiteralPath Function:\Move-ServerDirectory -Value $realMove
    }
    # Both the unexpected folder and the previous install survive.
    if ($raceMessage -notlike "*could not be moved back because $customServer is in the way. It is kept at $customServer.previous.*" -or
        (Test-Path -LiteralPath (Join-Path $customServer 'complete-stage')) -or
        -not (Test-Path -LiteralPath (Join-Path $customServer 'intruder') -PathType Container) -or
        -not (Test-Path -LiteralPath "$customServer.previous\ClientModules\MyCustomMod\SubModule.xml")) {
        throw "A folder that took the server's place mid swap did not stop the install: $raceMessage"
    }
} finally {
    $script:FixtureLaunchers = @('BannerlordCoopServer.exe')
    $script:FixtureRevision = 'first'
    Remove-Item -LiteralPath $installRoot -Recurse -Force -ErrorAction SilentlyContinue
}

$driveRootTarget = Join-Path ([IO.Path]::GetTempPath()) ('BannerlordCoopDriveRootServerTests-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $driveRootTarget -Force | Out-Null
try {
    $driveRootUsedNames = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Name.ToUpperInvariant() })
    $driveRootName = @(68..90 | ForEach-Object { ([char]$_).ToString() } | Where-Object { $driveRootUsedNames -notcontains $_ }) | Select-Object -First 1
    if (-not $driveRootName) { throw 'The drive-root server install test requires an available drive letter.' }
    & "$env:SystemRoot\System32\subst.exe" "$($driveRootName):" "$driveRootTarget"
    if ($LASTEXITCODE -ne 0) { throw 'The drive-root server install test could not map its temporary drive.' }
    try {
        $driveRootServer = Join-Path "$($driveRootName):\" 'BannerlordCoop Dedicated Server'
        $script:DownloadedLabels = @()
        Install-Server $validManifest.server $driveRootServer 'unused.exe'
        if (-not (Test-Path -LiteralPath (Join-Path $driveRootServer 'BannerlordCoopServer.exe') -PathType Leaf)) {
            throw 'The dedicated server was not installed into a folder directly under a drive root.'
        }
    } finally {
        & "$env:SystemRoot\System32\subst.exe" "$($driveRootName):" '/d'
    }
} finally {
    Remove-Item -LiteralPath $driveRootTarget -Recurse -Force -ErrorAction SilentlyContinue
}

function New-GatewayWebError {
    param(
        [Parameter(Mandatory = $true)][int]$StatusCode,
        [string]$ErrorCode = ''
    )

    $response = [pscustomobject]@{
        StatusCode = $StatusCode
        error = $ErrorCode
    }
    $exception = [Net.WebException]::new("Gateway $StatusCode")
    Add-Member -InputObject $exception -MemberType NoteProperty -Name Response -Value $response -Force
    $record = $null
    try { throw $exception } catch { $record = $_ }
    return $record
}

$pending = Get-NightlyTokenPollDecision -Response ([pscustomobject]@{ error = 'authorization_pending' })
if ($pending.Action -cne 'Continue') {
    throw 'A pending token JSON body aborted instead of continuing to poll.'
}
$accepted = Get-NightlyTokenPollDecision -Response ([pscustomobject]@{
    token_type = 'Bearer'
    access_token = 'n' * 43
    expires_in = 3600
})
if ($accepted.Action -cne 'Accept' -or $accepted.Token -cne ('n' * 43)) {
    throw 'A valid bearer token was not accepted.'
}
$used = Get-NightlyTokenPollDecision -Response ([pscustomobject]@{ error = 'already_used' })
if ($used.Action -cne 'Fail' -or $used.Message -notmatch 'already used') {
    throw 'An already-used verification did not tell the user to rerun the installer.'
}
$denied = Get-NightlyTokenPollDecision -ErrorRecord (New-GatewayWebError 403 'access_denied')
if ($denied.Action -cne 'Fail' -or $denied.Message -notmatch 'Discord access was denied') {
    throw 'A 403 token poll did not produce the access-denied guidance.'
}
$statusPending = Get-NightlyTokenPollDecision -ErrorRecord (New-GatewayWebError 428 'authorization_pending')
if ($statusPending.Action -cne 'Continue') {
    throw 'An HTTP 428 token poll did not continue waiting for Discord.'
}
$outage = Get-NightlyTokenPollDecision -ErrorRecord (New-GatewayWebError 503 'internal_error')
if ($outage.Action -cne 'Retry' -or $outage.Message -notmatch 'HTTP 503' -or $outage.Message -notmatch 'error=internal_error') {
    throw 'A 503 token poll did not retry with its status and gateway error code.'
}
$discordUpstream = Get-NightlyTokenPollDecision -ErrorRecord (New-GatewayWebError 502 'discord_membership_required')
if ($discordUpstream.Action -cne 'Fail' -or $discordUpstream.Message -notmatch 'HTTP 502; error=discord_membership_required') {
    throw 'A named Discord upstream failure retried instead of failing fast with its details.'
}
foreach ($forwardingCode in 'function_unreachable', 'function_response_invalid') {
    $forwarding = Get-NightlyTokenPollDecision -ErrorRecord (New-GatewayWebError 502 $forwardingCode)
    if ($forwarding.Action -cne 'Retry' -or $forwarding.Message -notmatch "HTTP 502; error=$forwardingCode") {
        throw "A Worker forwarding failure ($forwardingCode) did not retry with its details."
    }
}
$networkRecord = $null
try { throw [Net.WebException]::new('The underlying connection was closed: An unexpected error occurred on a send.') } catch { $networkRecord = $_ }
$network = Get-NightlyTokenPollDecision -ErrorRecord $networkRecord
if ($network.Action -cne 'Retry' -or $network.Message -notmatch 'WebException: The underlying connection was closed') {
    throw 'A token poll with no HTTP response did not retry with the network error text.'
}
$notFound = Get-NightlyTokenPollDecision -ErrorRecord (New-GatewayWebError 404)
if ($notFound.Action -cne 'Fail' -or $notFound.Message -notmatch '^The Discord verification check failed\. Details: HTTP 404') {
    throw 'An unexpected 404 token poll did not fail with its details.'
}
$invalid = Get-NightlyTokenPollDecision -Response ([pscustomobject]@{ token_type = 'Basic'; access_token = 'nope' })
if ($invalid.Action -cne 'Fail' -or $invalid.Message -cne 'The nightly authorization token is invalid. Details: response=invalid; bearer=false; token_length=4') {
    throw 'A malformed success body did not keep the invalid-token message.'
}
$htmlToken = Get-NightlyTokenPollDecision -Response '<html>intercepted</html>'
if ($htmlToken.Action -cne 'Fail' -or $htmlToken.Message -notmatch 'response=html' -or
    $htmlToken.Message -match 'intercepted|access_token') {
    throw 'An HTML token response did not report its safe response shape.'
}
$invalidSupport = @(Get-InstallationSupportLines $invalid.Message)
if ($invalidSupport.Count -ne 2 -or $invalidSupport[0] -notmatch 'open its verification link in a web browser' -or
    $invalidSupport[0] -match 'Cloudflare WARP|GoodbyeDPI') {
    throw 'An invalid token still led to unrelated DNS advice instead of the browser workaround.'
}
$supportLines = @(Get-InstallationSupportLines)
if ($supportLines.Count -ne 2 -or
    $supportLines[0] -cne 'If a DNS tool such as GoodbyeDPI is interfering, try Cloudflare WARP or turn that tool off, then run the installer again.' -or
    $supportLines[1] -cne 'If you need help, create a General Help support ticket in our Discord (https://discord.gg/5vJzfz5Zzy) and include this message.') {
    throw 'Installer failure help omitted the GoodbyeDPI or Discord guidance.'
}
$diagnosedSupport = @(Get-InstallationSupportLines 'GoodbyeDPI is running and is blocking nightly authorization. Turn off GoodbyeDPI, or enable Cloudflare WARP, then run the installer again.')
if ($diagnosedSupport.Count -ne 1 -or
    $diagnosedSupport[0] -cne 'If you need help, create a General Help support ticket in our Discord (https://discord.gg/5vJzfz5Zzy) and include this message.') {
    throw 'A diagnosed authorization failure still repeated the generic DNS advice.'
}
$unpublishedSupport = @(Get-InstallationSupportLines (Get-UnpublishedNightlyMessage))
if ($unpublishedSupport.Count -ne 1 -or
    $unpublishedSupport[0] -cne 'If you need help, create a General Help support ticket in our Discord (https://discord.gg/5vJzfz5Zzy) and include this message.') {
    throw 'An unpublished nightly still repeated the generic DNS advice.'
}

if ((Get-NightlyDpiToolName @('GoodbyeDPI', 'chrome')) -cne 'GoodbyeDPI') {
    throw 'GoodbyeDPI was not recognized as a nightly-blocking DNS tool.'
}
if ((Get-NightlyDpiToolName @('winws')) -cne 'zapret') {
    throw 'zapret winws was not recognized as a nightly-blocking DNS tool.'
}
if ((Get-NightlyDpiToolName @('explorer', 'chrome')) -cne '') {
    throw 'An ordinary process list was treated as a DPI tool.'
}
if (-not (Test-NightlyPhoneQrRecommended -ProcessNames @('goodbyedpi'))) {
    throw 'GoodbyeDPI did not enable the phone verification QR.'
}
if (Test-NightlyPhoneQrRecommended -ProcessNames @('chrome')) {
    throw 'An ordinary process list requested a phone verification QR.'
}
$qrUrl = 'https://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H'
$qrModules = Get-QrCodeModules $qrUrl
if ($qrModules.Length -ne 37 -or $qrModules[0].Length -ne 37) {
    throw 'The verification QR was not a version-5 matrix.'
}
$finder = '1111111'
if (($qrModules[0][0..6] -join '') -cne $finder -or
    ($qrModules[6][0..6] -join '') -cne $finder -or
    ($qrModules[0][30..36] -join '') -cne $finder -or
    ($qrModules[30][0..6] -join '') -cne $finder) {
    throw 'The verification QR is missing finder patterns.'
}
# Golden row cross-checked against the qrcode npm package (version 5, level L, mask 7, byte mode).
if (($qrModules[0] -join '') -cne '1111111001001100110010100111001111111') {
    throw 'The verification QR is not the scannable mask-7 layout.'
}
$qrText = Get-QrCodeText $qrUrl
if ($qrText -notmatch [char]0x2588 -or ($qrText -split "`r?`n" | Where-Object { $_.Length -gt 80 })) {
    throw 'The console QR was missing or wider than the installer window.'
}
$qrHtml = Get-NightlyPhoneVerificationHtml $qrUrl
if ($qrHtml -notmatch [regex]::Escape($qrUrl) -or $qrHtml -notmatch 'mobile data' -or $qrHtml -notmatch '<rect x="') {
    throw 'The phone verification page did not include a scannable QR for the activate URL.'
}
if (-not (Test-CloudflareWarpRunning @('warp-svc'))) {
    throw 'Cloudflare WARP was not detected from warp-svc.'
}
if (-not (Test-PrivateOrLocalAddress '192.168.1.1') -or (Test-PrivateOrLocalAddress '1.1.1.1')) {
    throw 'Private DNS hijack addresses were not classified correctly.'
}
if ((Get-NightlyHttpsInspectionProduct 'CN=Kaspersky Antivirus CA, O=Kaspersky Lab') -cne 'Kaspersky') {
    throw 'A Kaspersky intercepted certificate was not identified.'
}
if ((Get-NightlyHttpsInspectionProduct 'CN=WE1, O=Google Trust Services, C=US') -cne '') {
    throw 'A normal Cloudflare certificate was treated as HTTPS inspection.'
}
if ((Get-NightlyResponseInterceptKind '<html><title>Just a moment...</title></html>') -cne 'cloudflare_challenge') {
    throw 'A Cloudflare challenge page was not classified.'
}

$dpiDiagnosis = Get-NightlyAuthorizationDiagnosis -SessionResponse ([pscustomobject]@{}) -ProcessNames @('goodbyedpi') -TlsIssuer '' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($dpiDiagnosis.Code -cne 'dpi_tool' -or $dpiDiagnosis.Message -notmatch 'Turn off GoodbyeDPI, or enable Cloudflare WARP') {
    throw 'A GoodbyeDPI process did not produce the turn-off-or-WARP action.'
}
$dpiWithWarp = Get-NightlyAuthorizationDiagnosis -SessionResponse ([pscustomobject]@{}) -ProcessNames @('goodbyedpi', 'warp-svc') -TlsIssuer '' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($dpiWithWarp.Message -notmatch 'Turn off GoodbyeDPI, then run' -or $dpiWithWarp.Message -match 'enable Cloudflare WARP') {
    throw 'GoodbyeDPI running beside WARP still told the user to enable WARP.'
}
$avDiagnosis = Get-NightlyAuthorizationDiagnosis -SessionResponse ([pscustomobject]@{}) -ProcessNames @() -TlsIssuer 'CN=Bitdefender, O=Bitdefender' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($avDiagnosis.Code -cne 'https_inspection' -or $avDiagnosis.Message -notmatch 'Bitdefender' -or $avDiagnosis.Message -notmatch 'Turn off HTTPS') {
    throw 'An antivirus-intercepted certificate did not tell the user to disable HTTPS scanning.'
}
$dnsDiagnosis = Get-NightlyAuthorizationDiagnosis -SessionResponse ([pscustomobject]@{}) -ProcessNames @() -TlsIssuer '' -DnsAddresses @('127.0.0.1') -WinDivertRunning $false
if ($dnsDiagnosis.Code -cne 'dns_hijack' -or $dnsDiagnosis.Message -notmatch 'Set DNS to 1.1.1.1') {
    throw 'A hijacked gateway DNS answer did not tell the user to change DNS.'
}
$challengeDiagnosis = Get-NightlyAuthorizationDiagnosis -SessionResponse 'Attention Required! | Cloudflare' -ProcessNames @() -TlsIssuer '' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($challengeDiagnosis.Code -cne 'cloudflare_challenge') {
    throw 'A Cloudflare interstitial was not turned into a WARP action.'
}
$genericDiagnosis = Get-NightlyAuthorizationDiagnosis -SessionResponse ([pscustomobject]@{}) -ProcessNames @() -TlsIssuer '' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($genericDiagnosis.Code -cne 'invalid_response' -or $genericDiagnosis.Message -notmatch 'could not validate' -or $genericDiagnosis.Message -notmatch 'Details:') {
    throw 'An unclassified invalid session did not report a validation failure.'
}
if ((Get-InstallationSupportLines $genericDiagnosis.Message) -match 'try Cloudflare WARP') {
    throw 'An invalid JSON session still prompted speculative DNS advice.'
}

$closedRecord = $null
try { throw [Net.WebException]::new('The underlying connection was closed: An unexpected error occurred on a send.') } catch { $closedRecord = $_ }
$closedDiagnosis = Get-NightlyAuthorizationDiagnosis -SessionResponse $null -ErrorRecord $closedRecord -ProcessNames @() -TlsIssuer '' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($closedDiagnosis.Message -notmatch 'exception=type=WebException http=0' -or $closedDiagnosis.Message -notmatch 'Details:') {
    throw 'A connection-reset session failure hid the safe Windows error shape.'
}

$statusFromMessage = Get-HttpStatusCode $closedRecord
$remoteRecord = $null
try { throw [Net.WebException]::new('The remote server returned an error: (500) Internal Server Error') } catch { $remoteRecord = $_ }
if ((Get-HttpStatusCode $remoteRecord) -ne 500) {
    throw 'An HTTP status embedded in a WebException message was not recovered.'
}
if ($statusFromMessage -ne 0) {
    throw 'A connection-reset exception was treated as an HTTP status.'
}

$serverError = Get-NightlyAuthorizationDiagnosis -SessionResponse ([pscustomobject]@{ error = 'internal_error' }) -ErrorRecord (New-GatewayWebError 500 'internal_error') -ProcessNames @() -TlsIssuer '' -DnsAddresses @('1.1.1.1') -WinDivertRunning $false
if ($serverError.Code -cne 'internal_error' -or $serverError.Message -notmatch 'Wait a minute' -or $serverError.Message -notmatch 'error=internal_error') {
    throw 'A gateway internal_error was still blamed on GoodbyeDPI.'
}
$serverSupport = @(Get-InstallationSupportLines $serverError.Message)
if ($serverSupport.Count -ne 1 -or $serverSupport[0] -notmatch 'General Help support ticket in our Discord') {
    throw 'A gateway internal_error still repeated the generic DNS advice.'
}

$jsonSession = ConvertTo-NightlyJsonObject (@'
{"device_code":"ddddddddddddddddddddddddddddddddddddddddddd","user_code":"AB2D-EF3H","verification_uri":"https://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H","expires_in":600,"interval":3}
'@)
if (-not (Test-NightlyDeviceSessionResponse $jsonSession)) {
    throw 'A JSON string device session was not parsed before validation.'
}
if ((Get-NightlyDeviceSessionShape $jsonSession) -notmatch 'type=PSCustomObject device_length=43 device_valid=true user_length=9 user_valid=true uri_length=') {
    throw 'A valid session did not report its safe validation shape.'
}
foreach ($foreignUri in @(
    'https://bannerlordcoop-nightly-gateway.garrett-luskey.workers.dev/activate?code=AB2D-EF3H',
    'https://nightly.bannerlordcoop.com.attacker.invalid/activate?code=AB2D-EF3H',
    'https://nightlyXbannerlordcoop.com/activate?code=AB2D-EF3H',
    'http://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H'
)) {
    $foreignSession = [pscustomobject]@{
        device_code = 'd' * 43
        user_code = 'AB2D-EF3H'
        verification_uri = $foreignUri
        expires_in = 600
        interval = 3
    }
    if ((Test-NightlyDeviceSessionResponse $foreignSession) -or
        (Get-NightlyDeviceSessionShape $foreignSession) -notmatch 'uri_valid=false') {
        throw "A verification URI outside the gateway host was accepted: $foreignUri"
    }
}
if (-not (Test-PinClientArtifactUri 'https://nightly.bannerlordcoop.com/v1/artifacts/pins/1527333818711806084/Coop.7z') -or
    (Test-PinClientArtifactUri 'https://bannerlordcoop-nightly-gateway.garrett-luskey.workers.dev/v1/artifacts/pins/1527333818711806084/Coop.7z')) {
    throw 'Pin artifact host validation does not follow the canonical gateway host.'
}
if ((Get-NightlyDeviceSessionShape ([string][char]0xFEFF + '{"device_code":"secret"}')) -notmatch 'text length=.+ start=bom') {
    throw 'A leading BOM was not identified without exposing response text.'
}

# Case-insensitive matching under Turkish culture lowercases 'I' to dotless i
# (U+0131), which [A-Za-z] does not contain, so a random code with a capital I
# was rejected. Regexes are cached with the culture they were first built under,
# so this runs in a fresh process that starts in Turkish culture.
$turkishCheck = @'
$ErrorActionPreference = 'Stop'
[Threading.Thread]::CurrentThread.CurrentCulture = 'tr-TR'
if ('I'.ToLower() -cne [string][char]0x0131) { throw 'The Turkish culture check could not switch culture.' }
$env:BANNERLORDCOOP_INSTALLER_TEST = '1'
. '__INSTALLER__'
$code = 'I' + ('d' * 41) + 'I'
$session = [pscustomobject]@{
    device_code = $code
    user_code = 'AB2D-EF3H'
    verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H'
    expires_in = 600
    interval = 3
}
if (-not (Test-NightlyDeviceSessionResponse $session) -or
    (Get-NightlyDeviceSessionShape $session) -notmatch 'device_valid=true user_length=9 user_valid=true') {
    throw 'A device code containing a capital I was rejected under Turkish culture.'
}
$token = Get-NightlyTokenPollDecision -Response ([pscustomobject]@{ token_type = 'Bearer'; access_token = $code; expires_in = 3600 })
if ($token.Action -cne 'Accept' -or $token.Token -cne $code) {
    throw 'An access token containing a capital I was rejected under Turkish culture.'
}
$env:BANNERLORDCOOP_INSTALLER_PIN = $code
if ((Get-InstallerPin) -cne $code) {
    throw 'An installer pin containing a capital I was rejected under Turkish culture.'
}
'Turkish culture codes accepted.'
'@
$turkishCheck = $turkishCheck.Replace('__INSTALLER__', $installer.Replace("'", "''"))
$turkishOutput = & (Get-Process -Id $PID).Path -NoProfile -NonInteractive -EncodedCommand ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($turkishCheck))) 2>&1
if ($LASTEXITCODE -ne 0 -or ($turkishOutput | Out-String) -notmatch 'Turkish culture codes accepted\.') {
    throw "Nightly codes containing a capital I were rejected under Turkish culture: $($turkishOutput | Out-String)"
}
$script:NightlyAuthorizationSkipLiveProbes = $false
$script:NightlySessionRetrySeconds = 0
function Get-NightlyGatewayTlsIssuer { return '' }
function Get-NightlyGatewayDnsAddresses { return @('1.1.1.1') }
function Test-WinDivertServiceRunning { return $false }
function Get-NightlyDeviceSessionFromCurl {
    return [pscustomobject]@{ Response = $null; Summary = 'curl exit=60 text length=0 start=other' }
}
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    return [pscustomobject]@{
        device_code = 's' * 42
        user_code = 'KTL7-7FEH'
        verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=KTL7-7FEH'
        expires_in = 600
        interval = 3
    }
}
$sessionFailure = $null
try { Get-NightlyAccessToken | Out-Null } catch { $sessionFailure = $_.Exception.Message }
$script:NightlyAuthorizationSkipLiveProbes = $true
if ($sessionFailure -notmatch 'Session diagnostics v2' -or
    $sessionFailure -notmatch 'powershell1 object type=PSCustomObject device_length=42 device_valid=false' -or
    $sessionFailure -notmatch 'powershell2 object type=PSCustomObject device_length=42 device_valid=false' -or
    $sessionFailure -notmatch 'accepted=false' -or
    $sessionFailure -notmatch 'curl exit=60') {
    throw 'An invalid session did not retain safe diagnostics for every attempt.'
}
if ($sessionFailure -match 'ssssssss|KTL7-7FEH|activate\?code=|body=') {
    throw 'An invalid session exposed a device code, user code, or raw response body.'
}

$script:NightlyTokenPollMinimumSeconds = 0
$script:OpenedVerificationUri = $null
function Start-Process {
    param($FilePath)
    $script:OpenedVerificationUri = $FilePath
}
$script:TokenPolls = 0
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    if ([string]$Uri -match '/v1/device/sessions$') {
        return [pscustomobject]@{
            device_code = 'd' * 43
            user_code = 'AB2D-EF3H'
            verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H'
            expires_in = 600
            interval = 0
        }
    }
    $script:TokenPolls += 1
    if ($script:TokenPolls -eq 1) {
        return [pscustomobject]@{ error = 'authorization_pending' }
    }
    return (@{ token_type = 'Bearer'; access_token = 't' * 43; expires_in = 3600 } | ConvertTo-Json -Compress)
}
$polledToken = Get-NightlyAccessToken
if ($script:OpenedVerificationUri -notmatch '/activate\?code=AB2D-EF3H$') {
    throw 'The installer did not open the Discord verification URL.'
}
if ($script:TokenPolls -ne 2 -or $polledToken -cne ('t' * 43)) {
    throw 'A JSON-text bearer response failed after pending authorization.'
}

$script:NightlyObservedProcessNames = @('goodbyedpi')
$script:TokenPolls = 0
$script:OpenedVerificationUri = $null
$dpiQrOutput = (Get-NightlyAccessToken 6>&1 | Out-String)
$script:NightlyObservedProcessNames = $null
if ($script:OpenedVerificationUri -notmatch '/activate\?code=AB2D-EF3H$') {
    throw 'A GoodbyeDPI machine did not still open the Discord verification URL.'
}
if ($dpiQrOutput -notmatch 'mobile data' -or
    $dpiQrOutput -notmatch [regex]::Escape('https://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H') -or
    $dpiQrOutput -notmatch [char]0x2588) {
    throw 'GoodbyeDPI did not show a phone QR for the activate URL.'
}

$script:NightlyAuthorizationSkipLiveProbes = $false
$script:NightlySessionRetrySeconds = 0
function Get-NightlyDeviceSessionFromCurl {
    return [pscustomobject]@{
        Response = [pscustomobject]@{
            device_code = 'c' * 43
            user_code = 'AB2D-EF3H'
            verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=AB2D-EF3H'
            expires_in = 600
            interval = 0
        }
        Summary = 'curl exit=0 http=201 accepted=true'
    }
}
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    if ([string]$Uri -match '/v1/device/sessions$') { return [pscustomobject]@{} }
    return [pscustomobject]@{ token_type = 'Bearer'; access_token = 't' * 43 }
}
$curlToken = Get-NightlyAccessToken
$script:NightlyAuthorizationSkipLiveProbes = $true
if ($curlToken -cne ('t' * 43)) {
    throw 'A valid curl fallback session did not continue to token verification.'
}

$script:TokenPolls = 0
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    if ([string]$Uri -match '/v1/device/sessions$') {
        return [pscustomobject]@{
            device_code = 'e' * 43
            user_code = 'Z9K4-M7PX'
            verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=Z9K4-M7PX'
            expires_in = 600
            interval = 0
        }
    }
    return [pscustomobject]@{ error = 'already_used' }
}
$usedMessage = $null
try { Get-NightlyAccessToken | Out-Null } catch { $usedMessage = $_.Exception.Message }
if ($usedMessage -notmatch 'already used') {
    throw 'An already-used token poll still surfaced as an invalid token.'
}

$script:TokenPolls = 0
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    if ([string]$Uri -match '/v1/device/sessions$') {
        return [pscustomobject]@{
            device_code = 'f' * 43
            user_code = 'Q3W8-N5TR'
            verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=Q3W8-N5TR'
            expires_in = 600
            interval = 0
        }
    }
    $script:TokenPolls += 1
    if ($script:TokenPolls -eq 1) { throw (New-GatewayWebError 503 'internal_error').Exception }
    return [pscustomobject]@{ token_type = 'Bearer'; access_token = 'r' * 43; expires_in = 3600 }
}
$retryOutput = (& { $script:RetriedToken = Get-NightlyAccessToken } 6>&1 | Out-String)
if ($script:TokenPolls -ne 2 -or $script:RetriedToken -cne ('r' * 43)) {
    throw 'A transient 503 token poll did not retry until Discord verification succeeded.'
}
if ($retryOutput -notmatch 'Verification check failed, retrying\. Details: HTTP 503') {
    throw 'A retried token poll did not print its failure details.'
}

function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    if ([string]$Uri -match '/v1/device/sessions$') {
        return [pscustomobject]@{
            device_code = 'g' * 43
            user_code = 'H6J2-K9LM'
            verification_uri = 'https://nightly.bannerlordcoop.com/activate?code=H6J2-K9LM'
            expires_in = 600
            interval = 0
        }
    }
    throw (New-GatewayWebError 404).Exception
}
$unexpectedMessage = $null
try { Get-NightlyAccessToken | Out-Null } catch { $unexpectedMessage = $_.Exception.Message }
if ($unexpectedMessage -notmatch '^The Discord verification check failed\. Details: HTTP 404' -or $unexpectedMessage -match 'ScriptHalted') {
    throw 'An unexpected token poll failure was not reported with its details.'
}

$script:NightlyObservedProcessNames = @('goodbyedpi')
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    return [pscustomobject]@{}
}
$dpiAccessMessage = $null
try { Get-NightlyAccessToken | Out-Null } catch { $dpiAccessMessage = $_.Exception.Message }
$script:NightlyObservedProcessNames = $null
if ($dpiAccessMessage -notmatch 'Turn off GoodbyeDPI, or enable Cloudflare WARP') {
    throw 'A GoodbyeDPI machine still received the generic invalid-response error.'
}

$sevenZipRoot = Join-Path ([IO.Path]::GetTempPath()) ('BannerlordCoopSevenZipTests-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sevenZipRoot -Force | Out-Null
try {
    $script:SevenZipDownloadAttempts = 2
    $script:SevenZipDownloadRetrySeconds = 0
    $extractorBytes = [Text.Encoding]::UTF8.GetBytes('7zr-test')
    $hasher = [Security.Cryptography.SHA256]::Create()
    $script:SevenZipSha256 = [BitConverter]::ToString($hasher.ComputeHash($extractorBytes)).Replace('-', '').ToLowerInvariant()
    $hasher.Dispose()

    $script:SevenZipDownloads = @()
    function Save-SevenZipExtractor {
        param($Uri, $Destination)
        $script:SevenZipDownloads += [string]$Uri
        if ([string]$Uri -match '7-zip\.org') {
            [IO.File]::WriteAllBytes($Destination, $extractorBytes)
            return
        }
        throw 'The underlying connection was closed: An unexpected error occurred on a receive.'
    }
    $downloaded = Install-StandaloneSevenZip $sevenZipRoot
    if (-not (Test-Path -LiteralPath $downloaded -PathType Leaf)) {
        throw 'The standalone 7-Zip extractor was not saved after a fallback download.'
    }
    if ($script:SevenZipDownloads.Count -ne 3 -or
        $script:SevenZipDownloads[0] -notmatch '/7zr\.exe$' -or
        $script:SevenZipDownloads[0] -cne 'https://nightly.bannerlordcoop.com/7zr.exe' -or
        $script:SevenZipDownloads[1] -cne $script:SevenZipDownloads[0] -or
        $script:SevenZipDownloads[2] -cne 'https://www.7-zip.org/a/7zr.exe') {
        throw 'A dropped 7-zip.org-style connection did not retry the gateway and then fall back to the official extractor.'
    }

    $script:SevenZipDownloads = @()
    function Save-SevenZipExtractor {
        param($Uri, $Destination)
        $script:SevenZipDownloads += [string]$Uri
        throw 'The underlying connection was closed: An unexpected error occurred on a receive.'
    }
    $failedMessage = $null
    try { Install-StandaloneSevenZip $sevenZipRoot | Out-Null } catch { $failedMessage = $_.Exception.Message }
    if ($failedMessage -notmatch 'could not be downloaded' -or
        $failedMessage -notmatch 'install 7-Zip' -or
        $script:SevenZipDownloads.Count -ne 6) {
        throw 'A complete 7-Zip extractor download failure did not exhaust every source or tell the user to install 7-Zip.'
    }

    $script:SevenZipDownloads = @()
    function Save-SevenZipExtractor {
        param($Uri, $Destination)
        $script:SevenZipDownloads += [string]$Uri
        if ([string]$Uri -match 'github.com') {
            [IO.File]::WriteAllBytes($Destination, $extractorBytes)
            return
        }
        [IO.File]::WriteAllBytes($Destination, [Text.Encoding]::UTF8.GetBytes('wrong-extractor'))
    }
    $github = Install-StandaloneSevenZip $sevenZipRoot
    if (-not (Test-Path -LiteralPath $github -PathType Leaf) -or
        $script:SevenZipDownloads -notcontains 'https://github.com/ip7z/7zip/releases/download/26.02/7zr.exe') {
        throw 'A hash-mismatched extractor did not continue to the GitHub 7zr.exe release.'
    }
} finally {
    Remove-Item -LiteralPath $sevenZipRoot -Recurse -Force -ErrorAction SilentlyContinue
}

$emptyPin = Get-InstallerPin
if ($emptyPin -cne '') {
    throw 'An unset create-build pin was treated as present.'
}
$env:BANNERLORDCOOP_INSTALLER_PIN = ' not-a-pin '
$invalidPinMessage = $null
try { Get-InstallerPin | Out-Null } catch { $invalidPinMessage = $_.Exception.Message }
Remove-Item Env:BANNERLORDCOOP_INSTALLER_PIN -ErrorAction SilentlyContinue
if ($invalidPinMessage -notmatch 'create-build installer pin is invalid') {
    throw 'An invalid create-build pin did not fail closed.'
}
$validPin = 'P' * 43
$env:BANNERLORDCOOP_INSTALLER_PIN = "  $validPin  "
if ((Get-InstallerPin) -cne $validPin) {
    throw 'A valid create-build pin was not accepted.'
}
Remove-Item Env:BANNERLORDCOOP_INSTALLER_PIN -ErrorAction SilentlyContinue

$pinAccepted = Get-CreateBuildPinRedeemDecision -Response ([pscustomobject]@{
    token_type = 'Bearer'
    access_token = 'p' * 43
    expires_in = 3600
})
if ($pinAccepted.Action -cne 'Accept' -or $pinAccepted.Token -cne ('p' * 43)) {
    throw 'A valid create-build pin session was not accepted.'
}
function Invoke-RestMethod {
    param($Method, $Uri, $ContentType, $Body)
    throw (New-GatewayWebError 503 'internal_error').Exception
}
$pinOutageMessage = $null
try { Get-CreateBuildPinAccessToken -Pin ('P' * 43) | Out-Null } catch { $pinOutageMessage = $_.Exception.Message }
if ($pinOutageMessage -notmatch '^The create-build installer link could not be redeemed\. Details: HTTP 503' -or
    $pinOutageMessage -match 'ScriptHalted') {
    throw 'An unexpected create-build pin failure was not reported with its details.'
}
$pinUsed = Get-CreateBuildPinRedeemDecision -Response ([pscustomobject]@{ error = 'already_used' })
if ($pinUsed.Action -cne 'Fail' -or $pinUsed.Message -notmatch 'already used' -or $pinUsed.Message -notmatch 'new /create-build link') {
    throw 'An already-used create-build pin did not explain that the user needs a new link.'
}
$pinExpired = Get-CreateBuildPinRedeemDecision -ErrorRecord (New-GatewayWebError 400 'expired_token')
if ($pinExpired.Action -cne 'Fail' -or $pinExpired.Message -notmatch 'has expired') {
    throw 'An expired create-build pin did not produce the expected guidance.'
}

$pinClientUri = 'https://nightly.bannerlordcoop.com/v1/artifacts/pins/1527333818711806084/Coop.7z'
$pinServerUri = 'https://pub-bf6bfe4b880e4d1b83f4b09b10419f78.r2.dev/manual/1527333818711806084/BannerlordCoop-DedicatedServer-Win64-client-1234567-server-abcdef1.7z'
if (-not (Test-PinClientArtifactUri $pinClientUri)) {
    throw 'A valid pinned client URL was rejected.'
}
if (-not (Test-PinServerArtifactUri $pinServerUri)) {
    throw 'A valid pinned dedicated-server URL was rejected.'
}
if (Test-PinClientArtifactUri $script:ClientArchiveUri) {
    throw 'The latest nightly client URL was accepted as a create-build pin artifact.'
}
if (Test-PinServerArtifactUri $script:ServerArchiveUri) {
    throw 'The latest nightly server URL was accepted as a create-build pin artifact.'
}
if (Test-PinServerArtifactUri ($pinServerUri + '?extra=1')) {
    throw 'A pinned server URL with a query string was accepted.'
}

$validPinManifest = [pscustomobject]@{
    version = 1
    kind = 'create-build-pin'
    releaseDate = '2026-08-22'
    builtAt = '2026-08-22T15:00:00Z'
    headSha = 'a' * 40
    clientSha = 'a' * 40
    serverSha = 'b' * 40
    client = [pscustomobject]@{
        fileName = 'Coop.7z'
        bytes = 7000000
        sha256 = 'c' * 64
        publicUrl = $pinClientUri
    }
    server = [pscustomobject]@{
        fileName = 'BannerlordCoop-DedicatedServer-Win64-client-1234567-server-abcdef1.7z'
        bytes = 4380000000
        sha256 = 'd' * 64
        publicUrl = $pinServerUri
    }
}
function Invoke-RestMethod {
    param($Method, $Uri, $Headers)
    return $script:PinManifestResponse
}
$script:PinManifestResponse = $validPinManifest
$script:NightlyAccessToken = 'p' * 43
$pinManifest = Get-PinManifest
if ($pinManifest.kind -cne 'create-build-pin' -or $pinManifest.client.publicUrl -cne $pinClientUri) {
    throw 'A valid create-build pin manifest was rejected.'
}
$script:PinManifestResponse = $validPinManifest.PSObject.Copy()
$script:PinManifestResponse.client = $validPinManifest.client.PSObject.Copy()
$script:PinManifestResponse.client.publicUrl = $script:ClientArchiveUri
$rejectedPin = $false
try { Get-PinManifest | Out-Null } catch { $rejectedPin = $true }
if (-not $rejectedPin) {
    throw 'A pin manifest pointing at the latest nightly client was accepted.'
}

$script:NightlyAccessToken = 'p' * 43
if ((Get-ArchiveAuthorization $pinClientUri) -cne ('p' * 43)) {
    throw 'A gateway pin client download did not send the pin session bearer.'
}
if ($null -ne (Get-ArchiveAuthorization $pinServerUri)) {
    throw 'A public dedicated-server download sent a bearer token.'
}

Write-Host 'Installer tests passed.'
