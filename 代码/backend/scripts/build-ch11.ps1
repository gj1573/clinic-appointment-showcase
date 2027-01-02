#requires -Version 7.3
param([switch]$Offline, [switch]$Install)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$npm = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
$mvn = if ($IsWindows) { 'mvn.cmd' } else { 'mvn' }
$api = 'http://127.0.0.1:18611'
$previousBase = $env:VITE_CLINIC_API_BASE
$previousTarget = $env:CLINIC_DEV_API_TARGET
$previousMove = $env:VITE_RESCHEDULE_ENABLED
Push-Location "$PSScriptRoot/../.."
try {
    if ($Offline) { & $mvn -o -B -f backend/pom.xml package }
    else { & $mvn -B -f backend/pom.xml package }
    Set-Location staff-web
    if ($Install) { & $npm ci --no-audit --no-fund }
    $env:VITE_CLINIC_API_BASE = $api
    & $npm run build
    Set-Location ../patient-mini
    $env:VITE_RESCHEDULE_ENABLED = 'true'
    if ($Install) { & $npm ci --no-audit --no-fund }
    $env:VITE_CLINIC_API_BASE = $null
    $env:CLINIC_DEV_API_TARGET = $api
    & $npm run build:h5 -- --mode demo
    $env:VITE_CLINIC_API_BASE = $api
    $env:VITE_RESCHEDULE_ENABLED = $previousMove
    & $npm run build:mp-weixin -- --outDir dist/publish/mp-weixin
    $env:VITE_RESCHEDULE_ENABLED = 'true'
    & $npm run build:mp-weixin -- --mode demo
} finally {
    $env:VITE_RESCHEDULE_ENABLED = $previousMove
    $env:VITE_CLINIC_API_BASE = $previousBase
    $env:CLINIC_DEV_API_TARGET = $previousTarget
    Pop-Location
}
