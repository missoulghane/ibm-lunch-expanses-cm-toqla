---
name: ibm-expenses-concur
description: Crée dans SAP Concur (IBM, via w3 Travel & Expense) la note de frais « Frais Dejeuner <Mois> <AAAA> » d'un mois complet et y charge les PDF des repas du mois pour générer les lignes de dépense. La note reste en brouillon, jamais soumise. À utiliser quand l'utilisateur demande de créer ou de remplir sa note de frais de déjeuner dans Concur.
argument-hint: "[mois, ex. novembre 2026]"
---

Arguments reçus : $ARGUMENTS

1. Il faut un mois terminé. Si aucun mois n'est donné, demande-le et attends la réponse : ne le devine pas et ne reprends pas celui d'une demande précédente. Convertis en AAAA-MM (« novembre 2026 », « 11/2026 », « le mois dernier »). Sans année, prends l'occurrence la plus récente déjà terminée. Pour plusieurs mois, lance le script une fois par mois, l'un après l'autre. Le script refuse un mois en cours.
2. Le script charge les PDF de `~/ibm-expanses/expanse-reports/AAAA-MM/` (un second argument facultatif change ce dossier). S'il n'y en a pas, propose de lancer d'abord le skill `ibm-expenses-lunch` pour ce mois.
3. Confirme l'élément WBS avant toute exécution, même si l'utilisateur ne l'a pas évoqué : demande-lui (une seule question, puis attends la réponse) s'il garde le WBS par défaut `C.25VN4.005` (Non-billable OCR) ou s'il utilise un autre code WBS, à lui faire saisir. Ne devine jamais un autre code et ne reprends pas celui d'une demande précédente.
4. Préviens l'utilisateur qu'une fenêtre Chrome va s'ouvrir sur le portail w3 et qu'il devra peut-être s'y connecter (w3id, clé d'accès). Ne demande jamais son mot de passe ni un code.
5. Lance, avec un timeout de 600000 ms :
   `node "$HOME/.bob/skills/ibm-expenses-concur/concur.mjs" AAAA-MM`
   S'il a donné un autre WBS, ajoute `--wbs CODE` (ex. `--wbs C.25ABC.001`). Si le dossier des PDF est donné en second argument, `--wbs` se place après.
   Le script ouvre Concur par « Launch on web », crée la note « Frais Dejeuner <Mois> <AAAA> » (objet identique, catégorie « Déplacement lié au client », Compta facturation = Élément WBS, WBS confirmé), puis charge tous les PDF par « Charger les justificatifs » : Concur crée une dépense par PDF. Les autres valeurs sont des constantes en tête du script. Il ne soumet jamais la note. Si le WBS saisi n'existe pas dans Concur, le script échoue avec « 0 résultats » : relaie-le et redemande le code.
6. Donne le nom et le numéro de la note, le WBS utilisé, le nombre de dépenses, le total et le lien. Signale chaque ligne de « PROBLÈMES » et les avertissements Concur. Rappelle que la note est en brouillon : l'utilisateur la vérifie et la soumet lui-même dans Concur.

Code de sortie : 0 complet, 2 incomplet ou note déjà existante (rien n'est créé dans ce cas), 1 échec. Ne relance pas un mois dont la note existe : l'utilisateur doit d'abord la supprimer ou la compléter dans Concur. Concur signale en erreur une dépense déjà présente dans une autre note (doublon) : relaie-le, ne supprime rien toi-même. Si Chrome refuse de démarrer, une fenêtre d'une exécution précédente est sans doute restée ouverte sur le profil `~/.concur-profil` : demande à l'utilisateur de la fermer.
