---
title: AGPL-3.0 pour Peal, et licences Apache-2.0 et MIT pour le SDK, le contrat d'API, les skills et les nœuds n8n
date: 2026-12-08
summary: Le serveur, l'application web, la CLI, le serveur MCP et les stacks de Peal passent sous AGPL-3.0-only, tandis que le contrat d'API, le SDK TypeScript, les skills d'agents, les types partagés et les nœuds n8n restent sous licences permissives Apache-2.0 et MIT.
---

Le serveur, l'application web, la CLI, le serveur MCP, les processus IA, la documentation, le site et les stacks d'infrastructure de Peal sont désormais publiés sous la licence GNU Affero General Public License, version 3 (`AGPL-3.0-only`).

Les paquets que vous intégrez dans vos propres logiciels restent sous licences permissives afin que votre code demeure sous la licence de votre choix :

- `packages/peal-contract`, `packages/peal-sdk` (`@peal-social/sdk`), `packages/peal-skills` et `packages/peal-domain/shared` restent sous `Apache-2.0`, chacun avec son propre fichier `LICENSE` et `NOTICE`.
- `packages/peal-n8n` (`@peal-social/n8n-nodes-peal`) reste sous `MIT`.

L'auto-hébergement de Peal reste gratuit avec toutes les fonctionnalités. Si vous modifiez Peal et rendez votre version accessible sur un réseau, l'AGPL-3.0 demande de partager le code source de vos modifications sous la même licence. Une licence commerciale est également proposée via `hello@peal.social` pour les organisations auxquelles l'AGPL-3.0 ne convient pas.

Nous avons également supprimé le patch inutilisé de `@shotstack/shotstack-studio` afin que Peal n'embarque plus aucun code sous licence PolyForm Shield, tout en conservant le rendu vidéo via `@shotstack/schemas` (MIT) et l'API Shotstack de chaque espace de travail. Ce qui a été publié sous Apache-2.0 avant ce changement reste disponible sous cette licence.
