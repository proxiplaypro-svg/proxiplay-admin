# Email gagnant modifiable depuis l'Admin

Page `/admin/email-gagnant` (Sidebar > Communication > Email gagnant). Elle permet de modifier l'objet et le corps de l'email envoyé automatiquement au joueur qui gagne un lot.

## Fonctionnement

- Stockage : `app_config/prize_winner_email` `{subject, body, enabled, updated_at, updated_by}`.
- Écriture : uniquement par `PUT /api/admin/prize-winner-email`, après vérification du rôle admin côté serveur et validation du contenu. Les règles Firestore autorisent la lecture aux admins et refusent toute écriture client, y compris admin.
- Envoi : la Function `notifyPrizeWon` du backend mobile (`firebase/functions/prize_winner_email_template.js`) lit le document une fois par gain, remplace les variables et envoie l'email avec le même mailer qu'avant.
- Variables : `{{prenom}}`, `{{lot}}`, `{{enseigne}}`, `{{code}}`, `{{lien_boutique}}`, `{{ville}}`. `{{code}}` est obligatoire. Une variable inconnue est refusée à l'enregistrement et remplacée par une chaîne vide à l'envoi.
- Format : texte brut, sans HTML. Les sauts de ligne sont conservés. Objet limité à 200 caractères sur une ligne, corps limité à 5000 caractères.
- Repli : si le document est absent, illisible, inactif (`enabled` différent de `true`) ou invalide, la Function envoie exactement le texte codé en dur. Ce comportement est testé contre le handler d'origine, octet pour octet.
- Périmètre : le modèle ne s'applique qu'aux lots standard (enseigne et code à présenter). Les lots du jeu du parrainage (`prize_type: "referral_game"`) et les lots remis par ProxiPlay (`fulfillment_type: "platform"`) gardent leur texte. L'email commerçant et les push ne changent pas.
- Bouton « M'envoyer un test » : il appelle la callable `adminSendPrizeWinnerEmailTest` (backend mobile, us-central1), qui envoie le modèle saisi, avec des données fictives, à l'email du compte admin connecté. Aucun prize n'est créé, aucune notification n'est envoyée, rien n'est écrit.

La logique de `lib/admin/prizeWinnerEmail.ts` reproduit celle du backend. Le test `prize-winner-email.test.ts` compare les deux quand le worktree `../wt-fn-prize-winner-email` est présent.

## Tests

- `npm run test:prize-winner-email` : logique pure et test croisé avec le backend.
- `npm run test:prize-winner-email-api` : la route sur les émulateurs Auth et Firestore.
- Backend mobile : `test/prize_winner_email_template.test.js` (logique pure), plus `test/notify_prize_won_email_template.test.js` et `test/firestore_rules_prize_winner_email.test.js` (émulateur Firestore).

## Mise en production (dans cet ordre)

1. Function `notifyPrizeWon`, avec le repli, et `adminSendPrizeWinnerEmailTest`, déployées depuis le backend mobile par nom uniquement (`--only functions:notifyPrizeWon,functions:adminSendPrizeWinnerEmailTest`). Le fichier `.env.proxi-play-odzp2e` doit être présent dans `firebase/functions`.
2. Règles Firestore, depuis la source des règles actuellement en production, avec le bloc `app_config/prize_winner_email` ajouté.
3. Admin (Vercel, via `main`).

Dans un autre ordre, rien ne casse : sans document, la Function envoie le texte actuel. Sans les règles, l'Admin écrit quand même par le SDK admin. Sans la callable déployée, seul le bouton de test affiche une erreur.
