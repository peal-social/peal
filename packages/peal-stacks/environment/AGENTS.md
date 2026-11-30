# The Environment stack

One environment of Peal at Cloudflare, as an Alchemy stack with two
stages, `sandbox` and `production`: its tunnel, the host names that point
to it and its routes, its Access applications, the uptime server's service
token on the sandbox, its buckets in R2's EU jurisdiction with their
lifecycle, CORS and lock rules, a key per bucket, and the docs assistant's
Turnstile widget in production. It replaces the Pulumi project's
`environment` program.

- The stages differ by their settings alone (`src/Settings.ts`): add a
  setting rather than a branch on the stage's name. The stack refuses any
  other stage.
- It reads the Account stack's `peal` stage through its typed handle, so
  the Account stack deploys first.
- `src/Routes.ts` is the one list of the paths Access treats apart and of
  the tunnel's routes: an Access application's paths and the tunnel's
  patterns come from the same entries, and `ingressRules` builds the
  tunnel's configuration (`Cloudflare.Tunnel.Configuration`) with the
  audience tags of the applications declared beside it. A path added for
  an outside service goes there, with a case in `test/Routes.test.ts`.
- `tunnelIngress` says where the connector reads its routes: `local` while
  the server's connector still runs from the Ansible project's file, then
  `remote`, once it runs from the token alone. The tunnel itself is
  declared remotely managed from the start, so switching never replaces
  it.
- The tunnel, its host names and the buckets are
  `RemovalPolicy.protect()`. R2 refuses to delete a bucket that holds
  objects anyway.
- A bucket key is an account token: its id is the access key id, the
  SHA-256 of its value the secret access key. Cloudflare shows a token's
  value once, at its creation: a key made before this stack cannot be
  adopted, only made again.
- Tests never reach Cloudflare: they record the program with the Account
  stack's `Recording.ts`, and `test/sandbox-resources.ts` and
  `test/production-resources.ts` pin every resource each stage makes.
  Change a pin only with a change that stage is meant to take.
