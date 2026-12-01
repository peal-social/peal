# Outbound

The guarded client for every address a user chooses (a webhook endpoint, a
Mastodon instance, a feed, a site): `PublicHttp.ts` over `OutboundGuard.ts`
and `Transport.ts`.

- A request to a host a user chose goes through `PublicHttp`, never
  `FetchHttpClient` or a platform SDK's own client: the guard asks for
  HTTPS, resolves the host once, refuses an address that is not public
  (loopback, link-local, private ranges) or is the server's own, but the
  hosts `PEAL_OUTBOUND_ALLOWED_HOSTS` names, and the transport connects to
  the address it checked, with the name kept for TLS and `Host`.
- A large body (a platform's upload) goes as `stream` (`Transport.ts`
  `StreamedBody`: its length, then its chunks, each written once the one
  before left), never whole in memory; a chunk that fails, or a length
  that does not match, cuts the request before its end.
- A refusal is `OutboundRefused` with its `reason`. Neither a body nor an
  address's query goes into a log or a span.
- The made-up receiver host (`receiver.fake.invalid`, `FakeReceivers.ts`)
  exists in the outside in memory and on a developer's stage only, with
  its state in a `FakeStateStore`. A server's stage has `NoFakeReceivers`.
- `test/OutboundTls.test.ts` proves that a pinned address still checks the
  certificate against the name, under Node, as the runners run.
