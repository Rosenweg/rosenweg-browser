# SPDX-License-Identifier: GPL-3.0-or-later
# Syntax der PowerShell-Skripte pruefen (Parser) und, falls vorhanden, PSScriptAnalyzer laufen lassen.
# Aufruf: pwsh -NoProfile -File desktop/pruefen/powershell-pruefen.ps1
$ErrorActionPreference = 'Stop'
$fehler = 0
foreach ($datei in Get-ChildItem -Path (Join-Path $PSScriptRoot '..') -Filter *.ps1 -Recurse) {
    $token = $null; $parserFehler = $null
    [System.Management.Automation.Language.Parser]::ParseFile($datei.FullName, [ref]$token, [ref]$parserFehler) | Out-Null
    foreach ($f in $parserFehler) {
        Write-Host "$($datei.Name):$($f.Extent.StartLineNumber): $($f.Message)"
        $fehler++
    }
    if (Get-Module -ListAvailable PSScriptAnalyzer) {
        # Write-Host ist gewollt (Ausgabe fuer Menschen), Verben auf Deutsch; PSReviewUnusedParameter
        # meldet Parameter, die nur in Funktionen gelesen werden, faelschlich als unbenutzt
        $funde = Invoke-ScriptAnalyzer -Path $datei.FullName -Severity Warning, Error `
            -ExcludeRule PSAvoidUsingWriteHost, PSUseApprovedVerbs, PSUseShouldProcessForStateChangingFunctions, PSUseSingularNouns, PSReviewUnusedParameter
        foreach ($f in $funde) {
            Write-Host "$($datei.Name):$($f.Line): $($f.RuleName): $($f.Message)"
            $fehler++
        }
    } else {
        Write-Host 'Hinweis: PSScriptAnalyzer fehlt, nur Parser geprueft'
    }
    Write-Host "geprueft: $($datei.Name)"
}
if ($fehler) { Write-Host "$fehler Fund(e)"; exit 1 }
