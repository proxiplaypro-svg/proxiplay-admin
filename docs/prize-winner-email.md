# Email gagnant modifiable depuis l'Admin

Page `/admin/email-gagnant` (Sidebar > Communication > Email gagnant). Elle permet de modifier l'objet et le corps de l'email envoyé automatiquement au joueur qui gagne un lot.

## Deux modèles, selon « Qui remet le lot »

Le réglage « Qui remet le lot » du jeu (`fulfillment_type`, recopié sur chaque lot) choisit le modèle :

| Lot | Modèle | Document |
|---|---|---|
| Remis par le commerçant, par un partenaire, ou réglage non renseigné (anciens jeux) | « Lot remis par le commerçant » | `app_config/prize_winner_email` |
| Remis par ProxiPlay (`platform`) | « Lot remis par ProxiPlay » | `app_config/prize_winner_email_platform` |
| Jeu du parrainage (`prize_type: "referral_game"`) | aucun : texte actuel codé en dur | aucun |

Au 11/12/2026, la plupart des gains n'ont pas ce réglage (1 810 sur 2 269) : ils reçoivent le modèle « commerçant ». Pour qu'un lot remis par ProxiPlay reçoive le modèle ProxiPlay, il faut que le jeu soit réglé sur « ProxiPlay » à sa création.

## Fonctionnement

- Chaque document contient `{subject, body, enabled, updated_at, updated_by}`.
- Écriture : uniquement par `PUT /api/admin/prize-winner-email` avec `kind` (`merchant` ou `platform`), après vérification du rôle admin côté serveur et validation du contenu. `GET` renvoie les deux modèles. Aucune règle Firestore dédiée : les documents ne sont lus et écrits que côté serveur (route de l'Admin et Function, SDK admin). Sans règle qui les couvre, Firestore refuse tout accès client, admins compris. Aucun joker des règles de production ne couvre ces chemins.
- Envoi : la Function `notifyPrizeWon` du backend mobile (`firebase/functions/prize_winner_email_template.js`) lit le document du type du lot (une lecture par gain), remplace les variables et envoie l'email avec le même mailer qu'avant.
- Variables : `{{prenom}}`, `{{lot}}`, `{{enseigne}}`, `{{code}}`, `{{lien_boutique}}`, `{{ville}}`. `{{code}}` est obligatoire. Une variable inconnue est refusée à l'enregistrement et remplacée par une chaîne vide à l'envoi.
- Format : texte brut, sans HTML. Les sauts de ligne sont conservés. Objet limité à 200 caractères sur une ligne, corps limité à 5000 caractères.
- Repli : si le document du type du lot est absent, illisible, inactif (`enabled` différent de `true`) ou invalide, la Function envoie exactement le texte codé en dur pour ce type. Le modèle d'un type n'est jamais utilisé pour l'autre. Ce comportement est testé contre le handler d'origine, octet pour octet.
- « Restaurer le texte par défaut » remet le texte actuel du type affiché.
- L'email commerçant et les push ne changent pas.
- Bouton « M'envoyer un test » : il appelle la callable `adminSendPrizeWinnerEmailTest` (backend mobile, us-central1), qui envoie le modèle saisi, avec des données fictives, à l'email du compte admin connecté. Aucun prize n'est créé, aucune notification n'est envoyée, rien n'est écrit.

La logique de `lib/admin/prizeWinnerEmail.ts` reproduit celle du backend. Le test `prize-winner-email.test.ts` compare les deux quand le worktree `../wt-fn-prize-winner-email` est présent.

## Tests

- `npm run test:prize-winner-email` : logique pure et test croisé avec le backend.
- `npm run test:prize-winner-email-api` : la route sur les émulateurs Auth et Firestore.
- Backend mobile : `test/prize_winner_email_template.test.js` (logique pure), plus `test/notify_prize_won_email_template.test.js` (émulateur Firestore, handler d'origine contre handler modifié).

## Mise en production (dans cet ordre)

1. Function `notifyPrizeWon`, avec le repli, et `adminSendPrizeWinnerEmailTest`, déployées depuis le backend mobile par nom uniquement (`--only functions:notifyPrizeWon,functions:adminSendPrizeWinnerEmailTest`). Le fichier `.env.proxi-play-odzp2e` doit être présent dans `firebase/functions`.
2. Admin (Vercel, via `main`).

Aucune règle Firestore à déployer pour cette fonctionnalité.

Dans l'autre ordre, rien ne casse : sans document, la Function envoie le texte actuel. Sans la callable déployée, seul le bouton de test affiche une erreur.
