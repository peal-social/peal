# Webhooks

The webhooks model's server side: endpoint secrets, deliveries over the
guarded client, and what every other model's facts become as events.

- An endpoint's secret and its header values are drawn and sealed only by
  the routes in `WebhookRoutes.ts` and the public API's webhooks group
  (`../Public/WebhooksGroupLive.ts`): create, rotate, a change of headers,
  through `Issue.ts`. They are shown once, and kept sealed
  (`WebhookVault.ts`); the model's events hold handles, never a secret.
- `Issue.ts` settles what it drew by how the command went: recorded at the
  endpoint's version when it went through (one transaction, which also
  deletes what that version replaced), abandoned only on a rejection the
  command declares, and on anything else (a `ConsistencyTimeout`, a failed
  call) settled with the model: the internal `ReadHoldings` command reads
  what the endpoint holds through its aggregate, never a view, and the
  vault records that. Nothing drawn leaves the vault without the model's
  word: rows drawn and still unrecorded a quarter of an hour later (and
  rows recorded before versions were kept) are settled the same way
  before the next draw (`settleStale`, a few endpoints) and by the daily
  job (`settleAll`, `Jobs.ts`'s `webhooksSettle`, every endpoint in
  bounded rounds, each endpoint within `settleWithin`, stopping after
  `failuresInARow` failures in a row, its outcome logged, a warning when
  any endpoint failed). The settling a command's own failure starts waits a
  few seconds at most (`settleWithin`): its cluster may be the one that
  failed, and those two pick the rows up later. The vault never deletes a row
  another command has not recorded yet, nor one recorded at a newer
  version.
- Before drawing for an existing endpoint, the issuer reads its holdings:
  it seals headers only for an endpoint of the caller's workspace, for the
  origin the model has, copying kept values from the set the model names,
  and it draws no secret for an endpoint another workspace holds. The
  command carries the origin the set was sealed for and the kept headers
  it copied, and the model refuses a set sealed for another origin or
  missing a kept value.
- A fact becomes an event through `Publish.ts`: its payload is decoded with
  the catalogue's `Told` schema before `PublishEvent`, under
  `webhook:<eventId>` (`webhook:<eventId>/<n>` when one fact makes several).
  A payload carries ids, codes, instants and amounts, never a post's text,
  a handle or an address.
- Deliveries go through `PublicHttp` (`../Outbound/AGENTS.md`), signed as
  `Signature.ts` says. Receivers check that signature: changing its format
  is a change to the public API.
