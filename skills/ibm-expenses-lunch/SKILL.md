---
name: ibm-expenses-lunch
description: Télécharge en PDF, avec un récapitulatif Excel, les justificatifs de repas (tickets de cantine et justificatifs titres-restaurant) d'un mois complet depuis app.toqla.fr. À utiliser quand l'utilisateur demande ses justificatifs, tickets, reçus ou notes de frais de repas Toqla.
argument-hint: "[mois, ex. novembre 2026]"
---

Arguments reçus : $ARGUMENTS

1. Il faut un mois. Le skill traite toujours le mois entier, du premier au dernier jour. Si aucun mois n'est donné, demande-le et attends la réponse : ne le devine pas et ne reprends pas celui d'une demande précédente. Convertis en AAAA-MM (« novembre 2026 », « 11/2026 », « le mois dernier »). Sans année, prends l'occurrence la plus récente déjà commencée. Pour plusieurs mois, lance le script une fois par mois, l'un après l'autre. Si l'utilisateur donne des dates précises dans un mois, dis-lui que le mois entier sera traité.
2. Préviens l'utilisateur qu'une fenêtre Chrome va s'ouvrir et qu'il devra peut-être s'y connecter. Ne demande jamais son mot de passe ni un code.
3. Lance, avec un timeout de 600000 ms :
   `node "$HOME/.bob/skills/ibm-expenses-lunch/toqla.mjs" AAAA-MM`
   Les fichiers vont dans `~/ibm-expanses/expanse-reports/AAAA-MM/` (un second argument facultatif change ce dossier) : les PDF et `repas_AAAA-MM.xlsx` (date, montant, remboursement = min(13, montant), totaux). Le plafond est la constante `PLAFOND` du script. Relancer un mois recrée son fichier Excel.
4. Donne le nombre de PDF, le total dépensé, le total du remboursement et le dossier. Signale chaque ligne de « PROBLÈMES » : le résultat est alors incomplet. Si le mois est en cours, précise qu'il faudra relancer après la fin du mois.

Code de sortie : 0 complet, 2 incomplet, 1 échec. Si Chrome refuse de démarrer, une fenêtre d'une exécution précédente est sans doute restée ouverte sur le profil `~/.toqla-profil` : demande à l'utilisateur de la fermer.
