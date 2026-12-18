# Skills IBM Expenses pour Bob

Deux skills Bob :

- `ibm-expenses-lunch` : télécharge les justificatifs de repas du mois (Toqla) en PDF, avec un récapitulatif Excel.
- `ibm-expenses-concur` : crée dans SAP Concur la note de frais « Frais Dejeuner <Mois> <AAAA> » et y charge les PDF. La note reste en brouillon.

## Prérequis

- Avoir **créé au préalable son compte Toqla** (https://app.toqla.fr) et pouvoir s'y connecter : les scripts ne créent pas de compte et ne demandent jamais vos identifiants.
- Avoir **Google Chrome installé** sur son poste : les scripts pilotent ce Chrome. S'il est absent, le script d'installation tente de l'installer, mais il vaut mieux l'installer soi-même au préalable.
- Pour Concur : avoir accès à w3 Travel & Expense avec son w3id.

## Installation

L'installation se lance depuis un terminal (macOS) ou une invite de commandes / PowerShell (Windows). Les commandes ci-dessous se tapent donc dans cette fenêtre, pas dans Bob.

### macOS

1. Ouvrez l'application **Terminal** (Cmd + Espace, tapez « Terminal », Entrée).
2. Récupérez le dépôt et lancez l'installation :
```bash
git clone https://github.com/missoulghane/ibm-lunch-expanses-cm-toqla
cd ibm-lunch-expanses-cm-toqla
chmod +x install.sh
./install.sh
```
Si `git` n'est pas installé, macOS propose de l'installer. Vous pouvez aussi télécharger le dépôt en ZIP depuis GitHub (Code > Download ZIP), le décompresser, puis faire `cd` dans le dossier obtenu.

Node.js (>= 20) et Google Chrome sont installés s'ils manquent : via Homebrew si présent, sinon téléchargement depuis nodejs.org / google.com avec vérification (SHA-256 pour Node, signature pour Chrome). Chrome peut demander votre mot de passe administrateur.

### Windows 10 / 11

1. Ouvrez **PowerShell** ou l'**Invite de commandes (cmd)** (touche Windows, tapez « PowerShell » ou « cmd », Entrée). Un compte administrateur n'est pas nécessaire.
2. Récupérez le dépôt et lancez l'installation :
```powershell
git clone https://github.com/missoulghane/ibm-lunch-expanses-cm-toqla
cd ibm-lunch-expanses-cm-toqla
powershell -ExecutionPolicy Bypass -File .\install.ps1
```
Si `git` n'est pas installé, téléchargez le dépôt en ZIP depuis GitHub (Code > Download ZIP), décompressez-le, puis faites `cd` dans le dossier obtenu. Les commandes fonctionnent à l'identique dans PowerShell et dans cmd.

Node.js LTS et Google Chrome sont installés via `winget` s'ils manquent (une confirmation UAC peut apparaître).

Quand le script affiche « Terminé », fermez le terminal et redémarrez Bob.

## Ce que fait l'installation
1. Vérifie ou installe Node.js >= 20 et Google Chrome.
2. Copie les skills dans `~/.bob/skills/` (dossier global de Bob).
3. Lance `npm ci` dans chaque skill (`playwright-core`, `exceljs`).
4. Crée `~/ibm-expanses/expanse-reports/`, où sont écrits PDF et Excel.

Relancer le script met les skills à jour. Redémarrez ensuite Bob.

## Utilisation
Dans Bob : « Télécharge mes justificatifs de repas de novembre 2026 », puis « Crée ma note de frais de déjeuner de novembre 2026 dans Concur ». Vous pouvez aussi saisir `/skills` pour les sélectionner.

Avant de créer la note Concur, Bob demande de confirmer l'élément WBS : le défaut est `C.25VN4.005` (Non-billable OCR). Si vous en utilisez un autre, indiquez-le à Bob, qui lance le script avec `--wbs CODE` (en direct : `node ~/.bob/skills/ibm-expenses-concur/concur.mjs 2026-11 --wbs CODE`).

Une fenêtre Chrome s'ouvre. Connectez-vous à Toqla ou à w3id (la première fois seulement, par poste). Les scripts ne demandent jamais vos identifiants.

Les sessions sont stockées dans `~/.toqla-profil` et `~/.concur-profil`, propres à chaque poste.

## Contenu
```
install.sh / install.ps1
skills/
  ibm-expenses-lunch/   SKILL.md, toqla.mjs, package.json, package-lock.json
  ibm-expenses-concur/  SKILL.md, concur.mjs, package.json, package-lock.json
```
