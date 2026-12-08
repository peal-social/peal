---
title: Une requête renvoyée sous la même Idempotency-Key reçoit sa première réponse
date: 2026-12-08
summary: Dans les 24 heures qui suivent un succès, la même requête sous la même Idempotency-Key reçoit sa première réponse au lieu de s'exécuter à nouveau, et le SDK TypeScript renvoie désormais les écritures munies d'une clé sur cette base.
---

Une requête qui modifie quelque chose, renvoyée sous la même `Idempotency-Key` avec le même corps dans les 24 heures qui suivent un succès, ne s'exécute plus une seconde fois. Peal renvoie la première réponse, avec son statut et son corps, et l'en-tête `Peal-Idempotent-Replay: true`. Seul l'appelant qui a envoyé la première requête la reçoit.

Tant que la première requête s'exécute, ou pendant une minute au plus après qu'elle a été coupée avant sa réponse, la même est refusée avec une `409 idempotency_key_in_use` et un `Retry-After`. Renvoyée ensuite sous la même clé, elle reçoit la première réponse si la première requête a réussi, et s'exécute comme une nouvelle si elle a été coupée. Une clé réutilisée avec un autre corps dans les 30 jours qui suivent un succès est refusée avec une `409 idempotency_key_reused`.

Quelques opérations s'exécutent à nouveau, car leur réponse contient un secret, une valeur à usage unique ou une adresse qui expire, comme la création d'un point de terminaison webhook ou l'envoi d'un média. Leurs pages de référence le précisent.

Le SDK TypeScript ajoute une clé à chaque `POST`, `PUT` et `PATCH` envoyé sans clé, sauf `POST /api/v1/posts/bulk-import`, et renvoie une écriture munie d'une clé après une connexion coupée, un délai dépassé ou une `408`, `500`, `502`, `503` ou `504`. Il n'envoie qu'une fois les écritures qui ont pu agir hors de Peal avant d'échouer, comme la plupart des écritures publicitaires, une réponse à une mention ou le déclenchement d'un workflow. Vérifiez ce qui existe avant d'en renvoyer une. Si vous hébergez Peal vous-même, mettez à jour le serveur avant le SDK.

Les détails sont dans [Idempotence et fiabilité](https://docs.peal.social/peal-api/conventions/idempotency).
