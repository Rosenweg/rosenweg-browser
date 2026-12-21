# SPDX-License-Identifier: GPL-3.0-or-later
<#
.SYNOPSIS
    Rosenweg Browser fuer Windows einrichten (ohne Adminrechte).

.DESCRIPTION
    Laedt das offizielle Firefox (ESR) von Mozilla, prueft Pruefsumme (SHA512SUMS) und die
    Authenticode-Signatur von Mozilla, installiert es als eigene Kopie unter
    %LOCALAPPDATA%\Rosenweg Browser\Firefox und legt die Rosenweg-Richtlinien in
    distribution\policies.json. Dazu ein eigenes Profil, Verknuepfungen im Startmenue (und auf dem
    Desktop) mit dem Rosenweg-Logo und ein Eintrag unter "Apps" zum Entfernen.
    Ein vorhandener Firefox bleibt unberuehrt. Siehe desktop/README.md.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\rosenweg-browser-installieren.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\rosenweg-browser-installieren.ps1 -Deinstallieren -ProfilLoeschen
#>
[CmdletBinding()]
param(
    [switch]$Deinstallieren,
    [switch]$ProfilLoeschen,
    [ValidateSet('esr', 'release')][string]$Kanal = 'esr',
    [ValidatePattern('^[A-Za-z-]+$')][string]$Sprache = 'de',
    [switch]$Neu,
    [switch]$OhneDesktop
)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # sonst ist Invoke-WebRequest in PowerShell 5.1 sehr langsam
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$DesktopVersion = 'entwicklung'   # setzt desktop/paket.sh beim Release
$Repo = 'Rosenweg/rosenweg-browser'
$MozillaFpr = '14F26682D0916CDD81E37B6D61B7B526D98F0353'

$Basis = Join-Path $env:LOCALAPPDATA 'Rosenweg Browser'
$FirefoxOrdner = Join-Path $Basis 'Firefox'
$Profil = Join-Path $Basis 'Profil'
$Werkzeug = Join-Path $Basis 'Werkzeug'
$Startmenue = Join-Path ([Environment]::GetFolderPath('Programs')) 'Rosenweg Browser.lnk'
$DesktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Rosenweg Browser.lnk'
$AppsSchluessel = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\RosenwegBrowser'

function Fehler([string]$Text) { throw "Fehler: $Text" }

function Firefox-Laeuft {
    $prozesse = @(Get-Process -Name firefox -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($FirefoxOrdner, [StringComparison]::OrdinalIgnoreCase) })
    return $prozesse.Count -gt 0
}

function Weiterleitung([string]$Url) {
    $anfrage = [Net.HttpWebRequest]::Create($Url)
    $anfrage.Method = 'HEAD'
    $anfrage.AllowAutoRedirect = $false
    $antwort = $anfrage.GetResponse()
    try { return $antwort.Headers['Location'] } finally { $antwort.Close() }
}

function Holen([string]$Url, [string]$Datei) {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Datei
}

function Daten-Finden([string]$Temp) {
    $hier = $PSScriptRoot
    if ((Test-Path (Join-Path $hier 'richtlinien\policies.json')) -and (Test-Path (Join-Path $hier 'symbole\rosenweg-browser.ico'))) {
        return $hier
    }
    if ($DesktopVersion -eq 'entwicklung') { Fehler 'richtlinien\ und symbole\ fehlen neben dem Skript (ZIP vollstaendig entpacken)' }
    Write-Host "Lade die Dateien zu Rosenweg Browser $DesktopVersion ..."
    $zip = Join-Path $Temp 'desktop.zip'
    Holen "https://github.com/$Repo/releases/download/desktop-v$DesktopVersion/rosenweg-browser-desktop-$DesktopVersion.zip" $zip
    Expand-Archive -Path $zip -DestinationPath (Join-Path $Temp 'zip')
    $quelle = Join-Path $Temp "zip\rosenweg-browser-desktop-$DesktopVersion"
    if (-not (Test-Path (Join-Path $quelle 'richtlinien\policies.json'))) { Fehler 'ZIP unvollstaendig' }
    return $quelle
}

function Signatur-Gpg([string]$Summen, [string]$Asc, [string]$Schluessel) {
    # GPG gibt es unter Windows meist nicht; wenn doch (Gpg4win, Git), zusaetzlich pruefen
    $gpg = Get-Command gpg -ErrorAction SilentlyContinue
    if (-not $gpg) { return $false }
    $heim = Join-Path (Split-Path $Summen) 'gnupg'
    New-Item -ItemType Directory -Path $heim | Out-Null
    $env:GNUPGHOME = $heim
    # Meldungen auf stderr sind hier kein Abbruch: das gpg von Git (MSYS) versteht den Windows-Pfad in
    # GNUPGHOME nicht und kann gar nicht erst importieren (CI, 21.12.2026). Dann ist gpg nicht brauchbar,
    # geprueft wird weiter ueber SHA-512 und Authenticode. Scheitert erst die Pruefung selbst, ist das ernst.
    $vorher = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $gpg.Source --batch -q --import $Schluessel 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Host 'GPG hier nicht nutzbar, Pruefung ueber SHA-512 und Authenticode'
            return $false
        }
        $status = & $gpg.Source --batch --status-fd 1 --verify $Asc $Summen 2>$null
    } finally {
        $ErrorActionPreference = $vorher
        Remove-Item Env:\GNUPGHOME
    }
    if (-not ($status | Where-Object { $_ -match "^\[GNUPG:\] VALIDSIG .* $MozillaFpr$" })) {
        Fehler 'GPG-Signatur von SHA512SUMS ungueltig oder nicht von Mozilla'
    }
    return $true
}

function Firefox-Laden([string]$Temp) {
    $produkt = if ($Kanal -eq 'esr') { 'firefox-esr-latest-ssl' } else { 'firefox-latest-ssl' }
    $os = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'win64-aarch64' } else { 'win64' }
    $url = Weiterleitung "https://download.mozilla.org/?product=$produkt&os=$os&lang=$Sprache"
    if ($url -notmatch '^https://(download-installer\.cdn\.mozilla\.net|archive\.mozilla\.org)/pub/firefox/releases/([^/]+)/([^/]+)/([^/]+)/([^/]+)$') {
        Fehler "unerwartete Download-Adresse von Mozilla: $url"
    }
    $version = $Matches[2]; $plattform = $Matches[3]; $lang = $Matches[4]
    $datei = [Uri]::UnescapeDataString($Matches[5])
    if ($lang -ne $Sprache) { Fehler "Sprache $Sprache gibt es bei Mozilla nicht" }

    Write-Host "Lade Firefox $version ($plattform, $Sprache) von Mozilla ..."
    $exe = Join-Path $Temp 'firefox-setup.exe'
    Holen $url $exe
    $archiv = "https://archive.mozilla.org/pub/firefox/releases/$version"
    $summen = Join-Path $Temp 'SHA512SUMS'
    Holen "$archiv/SHA512SUMS" $summen
    Holen "$archiv/SHA512SUMS.asc" "$summen.asc"
    Holen "$archiv/KEY" (Join-Path $Temp 'KEY')
    if (Signatur-Gpg $summen "$summen.asc" (Join-Path $Temp 'KEY')) { Write-Host 'GPG-Signatur von Mozilla geprueft' }

    $name = "$plattform/$lang/$datei"
    $zeile = Get-Content $summen | Where-Object { $_.Substring(130) -eq $name } | Select-Object -First 1
    if (-not $zeile) { Fehler "$name steht nicht in SHA512SUMS" }
    $soll = $zeile.Substring(0, 128)
    $ist = (Get-FileHash -Algorithm SHA512 -Path $exe).Hash.ToLowerInvariant()
    if ($ist -ne $soll) { Fehler 'Pruefsumme stimmt nicht: Download beschaedigt oder veraendert' }
    Write-Host 'Pruefsumme (SHA-512) stimmt'

    $sig = Get-AuthenticodeSignature -FilePath $exe
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O="?Mozilla Corporation') {
        Fehler "Authenticode-Signatur nicht von Mozilla ($($sig.Status), $($sig.SignerCertificate.Subject))"
    }
    Write-Host 'Signatur von Mozilla (Authenticode) geprueft'

    if (Firefox-Laeuft) { Fehler 'Rosenweg Browser laeuft noch: bitte zuerst schliessen' }

    # Mozilla-Installer still, in den eigenen Ordner, ohne Verknuepfungen und ohne Wartungsdienst
    # (der braeuchte Adminrechte). In einen Ordner des Kontos schreibt er ohne Rueckfrage (UAC).
    $ini = Join-Path $Temp 'installieren.ini'
    @(
        '[Install]'
        "InstallDirectoryPath=$FirefoxOrdner"
        'TaskbarShortcut=false'
        'DesktopShortcut=false'
        'StartMenuShortcut=false'
        'PrivateBrowsingShortcut=false'
        'MaintenanceService=false'
        'RemoveDistributionDir=false'
        'OptionalExtensions=false'
        'RegisterDefaultAgent=false'
    ) | Set-Content -Path $ini -Encoding ASCII
    $p = Start-Process -FilePath $exe -ArgumentList "/INI=`"$ini`"" -Wait -PassThru
    if ($p.ExitCode -ne 0) { Fehler "Firefox-Installer endete mit $($p.ExitCode)" }
    if (-not (Test-Path (Join-Path $FirefoxOrdner 'firefox.exe'))) { Fehler 'firefox.exe fehlt nach der Installation' }
}

function Verknuepfung([string]$Pfad, [string]$Symbol) {
    $shell = New-Object -ComObject WScript.Shell
    $l = $shell.CreateShortcut($Pfad)
    $l.TargetPath = Join-Path $FirefoxOrdner 'firefox.exe'
    $l.Arguments = "-profile `"$Profil`""
    $l.WorkingDirectory = $FirefoxOrdner
    $l.IconLocation = "$Symbol,0"
    $l.Description = 'Rosenweg Browser (Firefox mit den Einstellungen der Siedlung Rosenweg)'
    $l.Save()
}

function Firefox-Version {
    $ini = Join-Path $FirefoxOrdner 'application.ini'
    if (-not (Test-Path $ini)) { return '' }
    $z = Get-Content $ini | Where-Object { $_ -like 'Version=*' } | Select-Object -First 1
    if ($z) { return $z.Substring(8) } else { return '' }
}

function Installieren {
    $temp = Join-Path ([IO.Path]::GetTempPath()) ("rosenweg-browser-" + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
        $quelle = Daten-Finden $temp
        if ($Neu -or -not (Test-Path (Join-Path $FirefoxOrdner 'firefox.exe'))) {
            Firefox-Laden $temp
        } else {
            Write-Host "Firefox $(Firefox-Version) ist schon da (neu laden mit -Neu); erneuere die Einrichtung"
        }

        $dist = Join-Path $FirefoxOrdner 'distribution'
        New-Item -ItemType Directory -Force -Path $dist | Out-Null
        Copy-Item -Force (Join-Path $quelle 'richtlinien\policies.json') (Join-Path $dist 'policies.json')

        # Kopie von Skript und Daten: fuer "Apps > Deinstallieren" und spaeteres Einrichten
        New-Item -ItemType Directory -Force -Path (Join-Path $Werkzeug 'richtlinien'), (Join-Path $Werkzeug 'symbole') | Out-Null
        if ($PSCommandPath -ne (Join-Path $Werkzeug 'rosenweg-browser-installieren.ps1')) {
            Copy-Item -Force $PSCommandPath (Join-Path $Werkzeug 'rosenweg-browser-installieren.ps1')
            Copy-Item -Force (Join-Path $quelle 'richtlinien\policies.json') (Join-Path $Werkzeug 'richtlinien\policies.json')
            Copy-Item -Force (Join-Path $quelle 'symbole\rosenweg-browser.ico') (Join-Path $Werkzeug 'symbole\rosenweg-browser.ico')
        }
        $symbol = Join-Path $Werkzeug 'symbole\rosenweg-browser.ico'
        New-Item -ItemType Directory -Force -Path $Profil | Out-Null

        Verknuepfung $Startmenue $symbol
        if (-not $OhneDesktop) { Verknuepfung $DesktopLink $symbol }

        $skript = Join-Path $Werkzeug 'rosenweg-browser-installieren.ps1'
        New-Item -Force -Path $AppsSchluessel | Out-Null
        $eintraege = @{
            DisplayName     = 'Rosenweg Browser'
            DisplayVersion  = (Firefox-Version)
            Publisher       = 'Siedlung Rosenweg'
            DisplayIcon     = $symbol
            InstallLocation = $Basis
            UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$skript`" -Deinstallieren"
            URLInfoAbout    = "https://github.com/$Repo"
        }
        foreach ($k in $eintraege.Keys) { Set-ItemProperty -Path $AppsSchluessel -Name $k -Value $eintraege[$k] }
        Set-ItemProperty -Path $AppsSchluessel -Name NoModify -Value 1 -Type DWord
        Set-ItemProperty -Path $AppsSchluessel -Name NoRepair -Value 1 -Type DWord

        Write-Host ''
        Write-Host "Rosenweg Browser ist eingerichtet (Firefox $(Firefox-Version), Kanal $Kanal)."
        Write-Host 'Starten: Startmenue oder Desktop, "Rosenweg Browser".'
    } finally {
        Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue
    }
}

function Deinstallieren {
    if (Firefox-Laeuft) { Fehler 'Rosenweg Browser laeuft noch: bitte zuerst schliessen' }
    $helfer = Join-Path $FirefoxOrdner 'uninstall\helper.exe'
    if (Test-Path $helfer) {
        # Mozillas Deinstallation entfernt auch die Eintraege, die der Firefox-Installer angelegt hat
        Start-Process -FilePath $helfer -ArgumentList '/S' -Wait
        for ($i = 0; $i -lt 60 -and (Test-Path (Join-Path $FirefoxOrdner 'firefox.exe')); $i++) { Start-Sleep -Seconds 1 }
    }
    Remove-Item -Recurse -Force $FirefoxOrdner -ErrorAction SilentlyContinue
    Remove-Item -Force $Startmenue, $DesktopLink -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $AppsSchluessel -ErrorAction SilentlyContinue
    if ($ProfilLoeschen) {
        Remove-Item -Recurse -Force $Profil -ErrorAction SilentlyContinue
        Write-Host "Profil geloescht: $Profil"
    } elseif (Test-Path $Profil) {
        Write-Host "Profil bleibt (Lesezeichen liegen ohnehin im Rosenweg-Konto): $Profil"
        Write-Host 'Ganz entfernen: nochmals mit -Deinstallieren -ProfilLoeschen'
    }
    # Werkzeug zuletzt: dieses Skript kann von dort laufen
    Remove-Item -Recurse -Force $Werkzeug -ErrorAction SilentlyContinue
    if (-not (Get-ChildItem -Force $Basis -ErrorAction SilentlyContinue)) { Remove-Item -Force $Basis -ErrorAction SilentlyContinue }
    Write-Host 'Rosenweg Browser ist entfernt.'
}

if ($Deinstallieren) { Deinstallieren } else { Installieren }
# Fehler brechen oben mit throw ab. Hier ist alles gut gegangen; ohne exit gaebe PowerShell den Code des
# letzten Programms zurueck (etwa gpg, das bewusst uebergangen wurde) und meldete Erfolg als Fehler.
exit 0
