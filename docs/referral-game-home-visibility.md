# Jeu du parrainage : masquer ou réafficher sur l'accueil

Admin > Parrainage > Jeu : « Masquer de l'accueil » et « Réafficher » sur un jeu terminé.

## Fonctionnement

| Situation | `status` | Accueil 1.1.4 | Accueil 1.1.5 (à développer) |
|---|---|---|---|
| Jeu actif | `active` | Emplacement prioritaire | Emplacement prioritaire |
| Terminé, visible | `ended` | Emplacement prioritaire, 14 jours après le tirage | Après « Jeux terminés », sans limite de durée |
| Terminé, masqué | `ended_hidden` | Rien | Rien |

L'accueil de la 1.1.4 cherche `status == "ended"` et `draw_status == "completed"`. Un champ
« visible » séparé serait ignoré par cette version : c'est pourquoi le masquage passe par le statut.

- Masquage possible seulement si `draw_status == "completed"` et `winner_uid` est renseigné. Avant le
  tirage, `drawReferralGameWinner` ignorerait un jeu masqué et le tirage n'aurait jamais lieu.
- L'API n'écrit que `status` et `updated_at` ; tout autre champ dans la même requête est refusé.
- Le masquage est propre à chaque jeu : une nouvelle campagne est visible, qu'elle soit activée à la
  main ou par `autoManageReferralGames`. L'ancien jeu reste masqué.
- Si deux jeux ont été tirés depuis moins de 14 jours, masquer le plus récent fait apparaître le
  précédent en 1.1.4 : masquer les deux.

## Conséquences vérifiées de `ended_hidden`

| Élément | Effet |
|---|---|
| Tirage de nuit, tirage manuel | Aucun second tirage (`already_finalized`) |
| Démarrage automatique, verrou du jeu actif | Aucun : seuls `draft` et `active` comptent |
| Tickets et récompenses en attente | Aucun : la décision vient de `draw_status` |
| « Mes lots », retrait du lot, réparation du lien | Aucun : ils lisent `prizes` et `my_lots` |
| Gagnant public, bandeau défilant | Aucun : `public_prize_winners` |
| Fiche du jeu dans l'application | Toujours accessible par son lien |
| Statistiques, « Lots & gagnants » | Aucun : ils comptent `prizes`, sans lire le statut du jeu |
| Règles Firestore | Aucun : elles ne lisent pas le statut du jeu |
| Publicités, campagne de partage | Aucun : données distinctes |
| Suppression dans l'Admin | Toujours refusée (gagnant et tickets) |

Exception : `adminRepairReferralGameDraw` écrit `status: "ended"`, donc réaffiche le jeu. Le bouton
« Reparer le jeu » n'est pas proposé pour un jeu masqué : le réafficher d'abord.

## Retour arrière

Réafficher les jeux masqués **avant** de revenir à une version de l'Admin antérieure : l'ancienne
interface les montre en « Brouillon » et ne sait pas les réafficher (ses actions de statut sont refusées).

## Tests

`npm run test:admin-api` (émulateurs) et `npm run test:referral-game-ui` (Chrome).
