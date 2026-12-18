#!/usr/bin/env bash
# Installe les skills IBM Expenses pour Bob sur macOS.
# - Vérifie / installe Node.js (>= 20) et Google Chrome
# - Copie les skills dans ~/.bob/skills
# - Installe leurs dépendances (npm ci)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILLS_SRC="$HERE/skills"
SKILLS_DST="$HOME/.bob/skills"
REPORTS="$HOME/ibm-expanses/expanse-reports"
NODE_MIN=20
LOCAL_NODE="$HOME/.local/node"

info() { printf '\n==> %s\n' "$*"; }
fail() { printf 'ERREUR : %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "Ce script est prévu pour macOS (utilisez install.ps1 sous Windows)."
[ "$(id -u)" -ne 0 ] || fail "Ne lancez pas ce script avec sudo : il s'installe dans votre dossier personnel."
[ -d "$SKILLS_SRC" ] || fail "Dossier 'skills' introuvable à côté du script."

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$major" -ge "$NODE_MIN" ]
}

chrome_ok() {
  [ -d "/Applications/Google Chrome.app" ]
}

# ---------- Node.js ----------
install_node_local() {
  # Sans Homebrew : archive officielle nodejs.org (HTTPS, somme SHA-256 vérifiée), sans droits admin.
  local arch tmp base ver tarball
  case "$(uname -m)" in
    arm64) arch="arm64" ;;
    x86_64) arch="x64" ;;
    *) fail "Architecture non prise en charge : $(uname -m)" ;;
  esac
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  ver="$(curl -fsSL --proto '=https' --tlsv1.2 --max-time 60 https://nodejs.org/dist/index.json \
        | grep -m1 '"lts":"' | sed -E 's/.*"version":"(v[0-9.]+)".*/\1/')"
  [ -n "$ver" ] || fail "Impossible de déterminer la dernière version LTS de Node.js."
  tarball="node-$ver-darwin-$arch.tar.gz"
  base="https://nodejs.org/dist/$ver"
  info "Téléchargement de Node.js $ver ($arch)"
  curl -fsSL --proto '=https' --tlsv1.2 --max-time 300 -o "$tmp/$tarball" "$base/$tarball"
  curl -fsSL --proto '=https' --tlsv1.2 --max-time 60 -o "$tmp/SHASUMS256.txt" "$base/SHASUMS256.txt"
  (cd "$tmp" && grep " $tarball\$" SHASUMS256.txt | shasum -a 256 -c -) || fail "Somme de contrôle Node.js invalide."
  rm -rf "$LOCAL_NODE"
  mkdir -p "$LOCAL_NODE"
  tar -xzf "$tmp/$tarball" -C "$LOCAL_NODE" --strip-components=1
  export PATH="$LOCAL_NODE/bin:$PATH"
  # Rend node disponible dans les prochains terminaux (et pour Bob).
  local line='export PATH="$HOME/.local/node/bin:$PATH"'
  for rc in "$HOME/.zprofile" "$HOME/.zshrc"; do
    touch "$rc"
    grep -qF "$line" "$rc" || printf '\n# Node.js (installé par ibm-expenses)\n%s\n' "$line" >> "$rc"
  done
}

info "Node.js"
if node_ok; then
  echo "OK : Node.js $(node -v)"
else
  if command -v brew >/dev/null 2>&1; then
    echo "Installation de Node.js via Homebrew…"
    brew install node
  else
    echo "Homebrew absent : installation locale de Node.js dans $LOCAL_NODE"
    install_node_local
  fi
  node_ok || fail "Node.js >= $NODE_MIN reste introuvable après installation."
  echo "OK : Node.js $(node -v)"
fi
command -v npm >/dev/null 2>&1 || fail "npm introuvable."

# ---------- Google Chrome ----------
install_chrome_dmg() {
  local tmp mnt
  tmp="$(mktemp -d)"
  mnt="$tmp/mnt"
  mkdir -p "$mnt"
  trap 'hdiutil detach "$mnt" -quiet >/dev/null 2>&1 || true; rm -rf "$tmp"' RETURN
  curl -fsSL --proto '=https' --tlsv1.2 --max-time 600 -o "$tmp/chrome.dmg" \
    https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg
  hdiutil attach "$tmp/chrome.dmg" -nobrowse -readonly -mountpoint "$mnt" -quiet
  codesign --verify --deep --strict "$mnt/Google Chrome.app" || fail "Signature de Chrome invalide."
  if ! cp -R "$mnt/Google Chrome.app" /Applications/ 2>/dev/null; then
    echo "Droits administrateur requis pour copier Chrome dans /Applications."
    sudo cp -R "$mnt/Google Chrome.app" /Applications/
  fi
}

info "Google Chrome"
if chrome_ok; then
  echo "OK : Google Chrome déjà installé"
else
  if command -v brew >/dev/null 2>&1; then
    echo "Installation de Google Chrome via Homebrew…"
    brew install --cask google-chrome
  else
    echo "Téléchargement de Google Chrome depuis google.com…"
    install_chrome_dmg
  fi
  chrome_ok || fail "Google Chrome reste introuvable après installation."
  echo "OK : Google Chrome installé"
fi

# ---------- Skills ----------
info "Installation des skills dans $SKILLS_DST"
mkdir -p "$SKILLS_DST" "$REPORTS"
for dir in "$SKILLS_SRC"/*/; do
  name="$(basename "$dir")"
  dest="$SKILLS_DST/$name"
  # Un ancien lien symbolique serait suivi par cp : on le retire d'abord.
  [ -L "$dest" ] && rm "$dest"
  mkdir -p "$dest"
  cp -R "$dir." "$dest/"
  echo "  - $name"
  (cd "$dest" && npm ci --no-audit --no-fund --loglevel=error)
done

info "Terminé"
cat <<EOF
Skills installés : $(ls "$SKILLS_DST" | grep '^ibm-expenses-' | tr '\n' ' ')
Rapports générés dans : $REPORTS

Prochaine étape : redémarrez Bob (ou rechargez la fenêtre), puis demandez par exemple :
  « Télécharge mes justificatifs de repas de novembre 2026 »
  « Crée ma note de frais de déjeuner de novembre 2026 dans Concur »
Une fenêtre Chrome s'ouvrira : connectez-vous à Toqla / w3id la première fois.
EOF
