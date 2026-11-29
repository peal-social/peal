# API contract

- The API only grows: add a field, an operation, an enum value or an error,
  never rename, remove or tighten one. `nx run peal-sdk:test` (in `bun run
  test`) compares the SDKs' document with the last released one
  (`packages/peal-sdk/released/openapi.json`, `scripts/api-changes.ts`) and
  fails on anything a client could break on; a break that is decided on goes
  into `released/accepted-changes.json` with its reason (the 64-bit
  byte counts are there: the same number on the wire, a wider type in the
  typed SDKs). A break the document cannot show goes there too, with a `kind`:
  `behaviour` (what an endpoint refuses now) or `sdk` (a type the
  generator renamed or narrowed, such as a status-named error body); the
  check keeps it until the release writes it to the changelog. A move of
  operations decided on (`kind` `move`, with `from`, `to` and the path
  parameter it `dropping`s) takes each operation under `from` to its place
  under `to`, where the check compares it as any other: every other
  difference still fails, and a move that moves nothing is stale. It also refuses a tighter limit on what is sent, a way of
  signing in that goes, a value or a union member no longer answered,
  null where there was always a value, and a baseline that lists nothing
  or is not the one the last release recorded (`released/openapi.sha256`).
  The target runs through `nx:run-commands`: `commands` outside `options`
  makes an `nx:noop` target that passes without running. Deprecate with
  `.annotateMerge(deprecated({ since, sunset?, link? }))`
  (`peal-contract/deprecation`): the document marks it and every answer
  carries `Deprecation` (RFC 9745) and `Sunset` (RFC 8594). `GET
  /api/changelog` serves `api-changelog.json`, which only `bun
  scripts/compat.ts --release --date … --title …` (in `packages/peal-sdk`)
  writes, when the SDKs are released: it records what changed and makes the
  current document the released one. The latest entry's day is the API's
  version (`apiVersion`, `src/api-version.ts`): the document's
  `info.version`, the `Peal-Version` header the server answers with and
  the one the SDKs and the command line send. The server counts what
  clients send and answers them alike; it translates nothing between
  versions.
- Every group is in one of three lists in `src/api.ts`, by who may call
  it, and a group in none is not in the API. `staffGroups`: those behind
  `StaffAccess`. `appGroups`, Peal's own clients' (the web app, the hosted
  pages, the command line, the platforms' callbacks): those that need no
  credential, and those whose every operation answers the person in their
  own session and refuses an API key and an application's token, with
  `/api/me`'s (a key or a token asks `credential.get` who it is).
  `publicGroups`: the rest, and `system`. `PublicApi` is the public list
  alone, and `Api` all three, with the same annotations (`annotated`) and
  identifier: the server, the web app and the command line use `Api`, and
  the document, the reference and the SDKs `PublicApi`. Build `Api` with
  `.add(...)`, never `addHttpApi`, which tags every group with the added
  API's title. The rule is per group: a group whose operations would fall
  in two lists becomes two groups (any credential reads
  `workspace.security.get`, a public group, while only an owner in their
  own session calls `workspace.secure`, in the app group `workspace`). The server's
  `test/app/audiences.test.ts` checks the lists: each group in exactly one,
  a bearer credential on every public operation but `system`'s, nothing
  public under `/api/admin` or `/api/me`, `StaffAccess` on the staff
  groups and on no other. Moving a group out of `publicGroups` removes its
  operations from the SDKs: record it in `released/accepted-changes.json`
  like any break.
- `openApiDocument()` (`peal-contract/openapi-document`) is the public
  API's OpenAPI 3.1 document (`PublicApi`) with a `webhooks` section: one entry per event type
  and `webhook.test`, each a `post` with its `operationId`
  (`on<PascalType>`), the three `webhook-` headers, and its payload, a
  component (`Webhook<PascalType>Payload`, registered through
  `HttpApi.AdditionalSchemas` so `$ref`s match). `scripts/openapi.ts` writes
  it for the docs and the server serves it at `/api/openapi.json` and
  `/openapi.json`: the server's tests check they are equal and list every
  event type. A new event type needs its summary there.
- `bun run check` lints the document with vacuum (`nx run
  peal-contract:openapi-lint`, `scripts/openapi-lint.ts`, which downloads
  the release it pins and checks its checksum): every rule of vacuum's
  `oas` and `owasp` sets, but those `openapi-lint.yaml` turns off, each
  with its reason, and Peal's own `property-description`; any finding
  fails the check. Fix a finding in the contract (an annotation, a
  schema), never in the JSON; one the contract decided on goes in
  `openapi-lint-ignore.yaml`, under its rule, with its reason.
- `openApiDocument()` finishes what Effect generates (`openapi-finish.ts`)
  from what the contract says: a field's description (`annotateKey`,
  which Effect writes as an `allOf`) beside its schema or `$ref`, a
  parameter's on the parameter, read from the endpoint's own schemas
  (Effect loses a query number's and a named schema's key description),
  a request body's from its payload schema's, a class's (an entity, an
  error) from the answers it is the body of (one part of a joined
  "A | B" each), each `_tag` as the kind of object, the `RateLimit` headers on
  every answer to a bearer credential but a 401, `Retry-After` on a 429,
  and examples: those `componentExamples` lists (`<namespace>-examples.ts`,
  each written as its type with `example(component, schema, value)`, which
  encodes it as the API does), then every other one made of its parts'
  (an enum's first value, a page of its items', an object of its required
  fields'), never made up.
- Describe every schema, field, parameter and payload the public API
  shows, as the reference and the SDKs' comments read them:
  - A named schema: `.annotate({ description, identifier })`; a class:
    `description` in its options. A field: `.annotateKey({ description })`,
    always, even on a named schema (annotating a named schema at a field
    makes it a second component, which the SDKs name apart). A path,
    query or header parameter: `.annotate({ description })` on its
    schema, or `annotateKey` where the schema is named. A struct's
    description goes before its `.check(...)`, which drops a later one.
  - One or two plain sentences that say what the value is and what the
    reader needs to use it: units, format, limits and defaults (read from
    the schema and the server, never guessed), what null or a missing
    field means, which endpoint answers an id. A noun phrase is enough for
    the obvious: "The tag's id." Say the same field the same way
    everywhere (`createdAt`: "When the tag was created, in UTC (ISO
    8601)."). No dashes, no "not X but Y", no filler: run the humanizer
    skill's rules on what you write.
  - A date is `InstantSchema` (`instant.ts`, `Schema.DateTimeUtc` marked
    `date-time`); give a string its `format` where it holds one (`uuid`
    for Peal's own ids, `uri`, `email`), never where it may hold another
    shape.
  - Examples are synthetic: made-up names and ids, `example.com`
    addresses, no real person, brand or product, and every id in the shape
    its schema takes.
  - An endpoint or a namespace that has a docs page links it
    (`externalDocs: docsLink(page, title)`, `docs-link.ts`); peal-docs'
    tests check each page exists.
- A group's identifier is its namespace, a dotted path of camelCase
  segments (`inbox.messages`), and an endpoint's is one word without a dot
  (`send`): the operation id is both (`inbox.messages.send`), the SDKs nest
  it (`client.inbox.messages.send`), and the document files it under its
  first segment (`inbox`), whose name and description in the reference are
  `namespaceTags`' (`openapi-document.ts`; a new top-level namespace of
  the public API needs its entry, and the app's and staff's have none). A workspace group's path starts with `/api/v1/` and the
  first segment in kebab case, and holds the later ones, in order, among
  its static segments (`/api/v1/inbox/messages/…`); only
  `workspace.billingActions` shares the billing reads' paths. No method
  has the name of a namespace beside it, and no namespace is called
  `peal`. A namespace that crosses contexts is several groups, one handlers
  layer each. The server's `test/app/namespaces.test.ts` checks these
  rules, and `packages/peal-sdk/scripts/spec.ts` stops on an SDK namespace
  whose last segment another one has. File and class names (`TagsApi`)
  and schema identifiers stay as they were.
- `GET /api/v1/credential` (`CredentialApi`, `credential.ts`) answers every
  principal `Authentication` knows, by kind (`user`, `apiKey`,
  `partnerKey`), never a key, a token, or a partner's workspaces: a new
  principal is a new member of `CredentialSchema`, and the server's
  `toCredential` and `CredentialCheck` (`Match.typeTags`) do not compile
  until it is described.
- The workspace endpoints are under `/api/v1/…` and never name the
  workspace in their path: each takes `headers: workspaceHeaders` (the
  optional `Peal-Workspace`, spread first into headers of its own), and a
  typed client's call passes `headers: forWorkspace(workspaceId)` where its
  credential belongs to no workspace. A path that names a workspace is a
  resource (the partner API's customers, the staff console's).
- Every contract error spreads `errorEnvelope` first, and its `code` is its
  tag in snake case (`errorCodeOf`): a tag never changes once published.
  The server's guide says how answers are shaped
  ([HTTP API and middlewares](../peal-server/AGENTS.md)).
