# Run under pwsh on the Windows runner. Never print signing input or the
# exception payload, pass it as a command argument, or export a key file.
param([switch]$SelfTest, [string]$TimestampServer = 'http://timestamp.digicert.com')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Read-SigningMaterial([string]$Encoded, [string]$Passphrase) {
    if (!$Encoded -and !$Passphrase) { return $null }
    if (!$Encoded -or !$Passphrase) { throw 'Incomplete signing configuration.' }
    $bytes = [Convert]::FromBase64String($Encoded)
    try {
        return [Security.Cryptography.X509Certificates.X509CertificateLoader]::LoadPkcs12(
            $bytes, $Passphrase, [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    } finally { [Array]::Clear($bytes, 0, $bytes.Length) }
}

function Sign-Package([string]$File, $Identity, [bool]$RequireTrust, [string]$Timestamp) {
    if (!$Identity.HasPrivateKey -or
        $Identity.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -cne 'Orcaonmars') {
        throw 'Invalid signing identity.'
    }
    # A timestamp keeps the signature valid after the certificate expires.
    $stamp = if ($Timestamp) { @{ TimestampServer = $Timestamp } } else { @{} }
    $null = Set-AuthenticodeSignature -LiteralPath $File -Certificate $Identity -HashAlgorithm SHA256 -IncludeChain NotRoot @stamp
    $result = Get-AuthenticodeSignature -LiteralPath $File
    if ($result.SignerCertificate.Thumbprint -ne $Identity.Thumbprint -or
        ($RequireTrust -and $result.Status -ne 'Valid') -or
        ($Timestamp -and !$result.TimeStamperCertificate)) { throw 'Signature verification failed.' }
}

function Test-Signing {
    if ($null -ne (Read-SigningMaterial '' '')) { throw 'Expected unsigned fallback.' }
    foreach ($case in @(@('invalid', ''), @('', 'missing'), @('invalid', 'invalid'))) {
        $rejected = $false
        try { $null = Read-SigningMaterial $case[0] $case[1] } catch { $rejected = $true }
        if (!$rejected) { throw 'Expected a closed failure.' }
    }
    # A throwaway, untrusted signer exercises the same in-memory path. Never
    # import it into a store or sign any file eligible for artifact upload.
    $sample = Join-Path ([IO.Path]::GetTempPath()) ('orbit-sign-' + [guid]::NewGuid().ToString('N') + '.exe')
    $key = [Security.Cryptography.RSA]::Create(2048)
    try {
        $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
            'CN=Orcaonmars', $key, [Security.Cryptography.HashAlgorithmName]::SHA256,
            [Security.Cryptography.RSASignaturePadding]::Pkcs1)
        $oids = [Security.Cryptography.OidCollection]::new()
        $null = $oids.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3'))
        $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids, $true))
        $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new(
            [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature, $true))
        $now = [DateTimeOffset]::UtcNow
        $issuer = $request.CreateSelfSigned($now.AddMinutes(-1), $now.AddMinutes(15))
        $passphrase = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        $pfx = $issuer.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $passphrase)
        $signer = Read-SigningMaterial ([Convert]::ToBase64String($pfx)) $passphrase
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\dist\main\OrbitDrive.exe') -Destination $sample
        Sign-Package $sample $signer $false ''
        'Unsigned fallback, incomplete input rejection and disposable signing passed.'
    } finally {
        if ($signer) { $signer.Dispose() }
        if ($issuer) { $issuer.Dispose() }
        if ($pfx) { [Array]::Clear($pfx, 0, $pfx.Length) }
        $key.Dispose()
        Remove-Item -LiteralPath $sample -ErrorAction SilentlyContinue
    }
}

if ($SelfTest) { Test-Signing; return }
try {
    try {
        $identity = Read-SigningMaterial $env:ORBIT_WINDOWS_PFX_BASE64 $env:ORBIT_WINDOWS_PFX_PASSWORD
    } finally {
        $env:ORBIT_WINDOWS_PFX_BASE64 = $null
        $env:ORBIT_WINDOWS_PFX_PASSWORD = $null
    }
    $mode = 'unsigned'
    if ($identity) {
        $root = Split-Path -Parent $PSScriptRoot
        $version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
        if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid package version.' }
        $folder = if ($version -eq '0.1.0') { 'release' } else { "release-$version" }
        Sign-Package (Join-Path $root "$folder\Pagoda-Setup-$version-x64.exe") $identity $true $TimestampServer
        $mode = 'signed'
    }
    if ($env:GITHUB_OUTPUT) { Add-Content -LiteralPath $env:GITHUB_OUTPUT -Value "mode=$mode" }
    "Installer: $mode."
} catch {
    throw 'Windows signing failed. Check both signing secrets, publisher, certificate trust and the timestamp server.'
} finally {
    if ($identity) { $identity.Dispose() }
}
