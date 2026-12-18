# Installe les skills IBM Expenses pour Bob sur Windows 10/11.
# - Vérifie / installe Node.js (>= 20) et Google Chrome (via winget)
# - Copie les skills dans %USERPROFILE%\.bob\skills
# - Installe leurs dépendances (npm ci)
#
# Lancement : clic droit > Exécuter avec PowerShell, ou
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
$ErrorActionPreference = 'Stop'

$Here      = Split-Path -Parent $MyInvocation.MyCommand.Path
$SkillsSrc = Join-Path $Here 'skills'
$SkillsDst = Join-Path $HOME '.bob\skills'
$Reports   = Join-Path $HOME 'ibm-expanses\expanse-reports'
$NodeMin   = 20

function Info($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "ERREUR : $m" -ForegroundColor Red; exit 1 }

if (-not (Test-Path $SkillsSrc)) { Fail "Dossier 'skills' introuvable à côté du script." }

function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user    = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machine;$user"
}

function Test-Node {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $cmd) { return $false }
    $major = [int](& node -p "process.versions.node.split('.')[0]")
    return ($major -ge $NodeMin)
}

function Test-Chrome {
    $paths = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    )
    foreach ($p in $paths) { if ($p -and (Test-Path $p)) { return $true } }
    return $false
}

function Install-WithWinget($id) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Fail "winget est introuvable. Installez 'App Installer' depuis le Microsoft Store, ou installez $id manuellement, puis relancez ce script."
    }
    winget install --id $id --exact --source winget --silent `
        --accept-package-agreements --accept-source-agreements
    # Code 0 = installé ; -1978335189 = déjà à jour (aucune mise à jour applicable).
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) {
        Fail "L'installation de $id via winget a échoué (code $LASTEXITCODE)."
    }
}

# ---------- Node.js ----------
Info 'Node.js'
if (Test-Node) {
    Write-Host "OK : Node.js $(& node -v)"
} else {
    Write-Host 'Installation de Node.js LTS via winget…'
    Install-WithWinget 'OpenJS.NodeJS.LTS'
    Update-SessionPath
    if (-not (Test-Node)) { Fail "Node.js >= $NodeMin reste introuvable. Fermez et rouvrez PowerShell puis relancez le script." }
    Write-Host "OK : Node.js $(& node -v)"
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail 'npm introuvable.' }

# ---------- Google Chrome ----------
Info 'Google Chrome'
if (Test-Chrome) {
    Write-Host 'OK : Google Chrome déjà installé'
} else {
    Write-Host 'Installation de Google Chrome via winget…'
    Install-WithWinget 'Google.Chrome'
    if (-not (Test-Chrome)) { Fail 'Google Chrome reste introuvable après installation.' }
    Write-Host 'OK : Google Chrome installé'
}

# ---------- Skills ----------
Info "Installation des skills dans $SkillsDst"
New-Item -ItemType Directory -Force -Path $SkillsDst, $Reports | Out-Null
foreach ($dir in Get-ChildItem -Path $SkillsSrc -Directory) {
    $dest = Join-Path $SkillsDst $dir.Name
    # Un ancien lien symbolique/jonction est supprimé sans toucher à sa cible.
    if ((Test-Path $dest) -and ((Get-Item $dest).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        (Get-Item $dest).Delete()
    }
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item -Path (Join-Path $dir.FullName '*') -Destination $dest -Recurse -Force
    Write-Host "  - $($dir.Name)"
    Push-Location $dest
    try {
        & npm ci --no-audit --no-fund --loglevel=error
        if ($LASTEXITCODE -ne 0) { Fail "npm ci a échoué dans $dest" }
    } finally { Pop-Location }
}

Info 'Terminé'
Write-Host "Skills installés dans : $SkillsDst"
Write-Host "Rapports générés dans : $Reports"
Write-Host @"

Prochaine étape : redémarrez Bob (ou rechargez la fenêtre), puis demandez par exemple :
  « Télécharge mes justificatifs de repas de novembre 2026 »
  « Crée ma note de frais de déjeuner de novembre 2026 dans Concur »
Une fenêtre Chrome s'ouvrira : connectez-vous à Toqla / w3id la première fois.
"@
