#Requires -Version 5.1
<#
    Build the complete desktop bundle:
      1. Build the React frontend (Vite)          -> frontend/dist
      2. Build the FastAPI backend (PyInstaller)  -> dist/GSTClientApp
      3. Package Electron + backend (electron-builder) -> frontend/release

    Usage (from anywhere):
        powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
        powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 -SkipLint
#>
[CmdletBinding()]
param(
    [switch]$SkipLint,
    [switch]$SkipFrontend,
    [switch]$SkipBackend
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Frontend = Join-Path $Root "frontend"
$Python = if ($env:PYTHON) { $env:PYTHON } else { "python" }

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-LastExit([string]$What) {
    if ($LASTEXITCODE -ne 0) {
        throw "$What failed (exit code $LASTEXITCODE)."
    }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is not installed or not on PATH." }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "npm is not installed or not on PATH." }
if (-not (Get-Command $Python -ErrorAction SilentlyContinue)) { throw "Python ('$Python') is not installed or not on PATH." }

if (-not (Test-Path (Join-Path $Frontend "node_modules"))) {
    Write-Step "Installing frontend dependencies"
    Push-Location $Frontend
    try {
        npm install
        Assert-LastExit "npm install"
    } finally {
        Pop-Location
    }
}

if (-not $SkipFrontend) {
    if (-not $SkipLint) {
        Write-Step "Linting frontend"
        Push-Location $Frontend
        try {
            npm run lint
            Assert-LastExit "Frontend lint"
        } finally {
            Pop-Location
        }
    }

    Write-Step "Building frontend"
    Push-Location $Frontend
    try {
        npm run build
        Assert-LastExit "Frontend build"
    } finally {
        Pop-Location
    }
}

if (-not $SkipBackend) {
    Write-Step "Building backend (PyInstaller)"
    & $Python -c "import PyInstaller" 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller is not installed for '$Python'. Run: $Python -m pip install -r requirements.txt"
    }
    Remove-Item -Recurse -Force (Join-Path $Root "build"), (Join-Path $Root "dist") -ErrorAction SilentlyContinue
    Push-Location $Root
    try {
        & $Python -m PyInstaller "GSTClientApp.spec" --noconfirm --clean
        Assert-LastExit "Backend build"
    } finally {
        Pop-Location
    }
}

$BackendExe = Join-Path $Root "dist\GSTClientApp\GSTClientApp.exe"
if (-not (Test-Path $BackendExe)) {
    throw "Backend executable not found at $BackendExe. Build the backend first."
}
$FrontendIndex = Join-Path $Frontend "dist\index.html"
if (-not (Test-Path $FrontendIndex)) {
    throw "Frontend build not found at $FrontendIndex. Build the frontend first."
}

# The installer bundles backend/.env (Google OAuth + SMTP seeds) so a fresh
# laptop imports them on first launch. Never package without one: fall back
# to the placeholder template and warn loudly instead of failing the build.
$BundledEnv = Join-Path $Root "backend\.env"
if (-not (Test-Path $BundledEnv)) {
    Copy-Item (Join-Path $Root "backend\.env.example") $BundledEnv
    Write-Host "WARNING: backend\.env was missing - created it from .env.example (placeholder credentials). Fill in GOOGLE_CLIENT_ID/SECRET before distributing." -ForegroundColor Yellow
}

Write-Step "Packaging Electron app (electron-builder)"
$ReleaseDir = Join-Path $Frontend "release"
Remove-Item -Recurse -Force (Join-Path $ReleaseDir "win-unpacked") -ErrorAction SilentlyContinue
Push-Location $Frontend
try {
    npx --no-install electron-builder --win
    Assert-LastExit "electron-builder"
} finally {
    Pop-Location
}

Write-Step "Verifying packaged output"
$Unpacked = Join-Path $ReleaseDir "win-unpacked"
$Resources = Join-Path $Unpacked "resources"
$Checks = @(
    @{ Name = "app.asar"; Path = (Join-Path $Resources "app.asar") },
    @{ Name = "backend exe"; Path = (Join-Path $Resources "backend\GSTClientApp.exe") },
    @{ Name = "backend frontend build"; Path = (Join-Path $Resources "backend\frontend_dist\index.html") },
    @{ Name = "app executable"; Path = (Join-Path $Unpacked "GST Client Management System.exe") }
)
$missing = @()
foreach ($check in $Checks) {
    if (Test-Path $check.Path) {
        Write-Host ("  [ok] {0}" -f $check.Name) -ForegroundColor Green
    } else {
        Write-Host ("  [MISSING] {0} -> {1}" -f $check.Name, $check.Path) -ForegroundColor Red
        $missing += $check.Name
    }
}

$installer = Get-ChildItem -Path $ReleaseDir -Filter "*.exe" -File |
    Where-Object { $_.Name -notlike "*.__uninstaller.exe" } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if ($installer) {
    Write-Host ("`nInstaller: {0} ({1:N1} MB)" -f $installer.FullName, ($installer.Length / 1MB)) -ForegroundColor Cyan
}

if ($missing.Count -gt 0) {
    throw "Packaging incomplete. Missing: $($missing -join ', ')"
}

Write-Host "`nBuild complete." -ForegroundColor Green
