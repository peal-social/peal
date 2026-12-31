# Hand-written SDK files

Fern generates [`peal-typescript-sdk`](https://github.com/peal-social/peal-typescript-sdk) and [`peal-python-sdk`](https://github.com/peal-social/peal-python-sdk) from `generators.yml` and `openapi/openapi.json`. The files here add what Fern can't generate:

- `media.upload`, which sends a file in one call
- signature checks for webhooks (`constructEvent`, `construct_event`)
- errors with the API's message, code and hint
- a usage guide for coding agents (`AGENTS.md`) inside both packages
- the `PEAL_BASE_URL` environment variable

Each SDK repository lists its copies in `.fernignore`, so Fern leaves them alone.

| File here                                    | File in the SDK repository              |
| -------------------------------------------- | --------------------------------------- |
| `typescript/.fernignore`                     | `.fernignore`                           |
| `typescript/AGENTS.md.template`              | `AGENTS.md`                             |
| `typescript/index.ts.template`               | `src/index.ts`                          |
| `typescript/PealClient.ts.template`          | `src/wrapper/PealClient.ts`             |
| `typescript/PealError.ts.template`           | `src/errors/PealError.ts`               |
| `typescript/media.ts.template`               | `src/wrapper/media.ts`                  |
| `typescript/webhooks.ts`                     | `src/wrapper/webhooks.ts`               |
| `typescript/client.test.ts.template`         | `tests/custom/client.test.ts`           |
| `typescript/rename-to-esm-files.js.template` | `scripts/rename-to-esm-files.js`        |
| `python/.fernignore`                         | `.fernignore`                           |
| `python/AGENTS.md.template`                  | `AGENTS.md`                             |
| `python/USAGE.md.template`                   | `src/peal_social/AGENTS.md`             |
| `python/client.py`                           | `src/peal_social/client.py`             |
| `python/api_error.py`                        | `src/peal_social/core/api_error.py`     |
| `python/media_custom.py`                     | `src/peal_social/media_custom.py`       |
| `python/webhooks_custom.py`                  | `src/peal_social/webhooks_custom.py`    |
| `python/test_client.py`                      | `tests/custom/test_client.py`           |
| `python/python-versions.yml.template`        | `.github/workflows/python-versions.yml` |

## Change one

Edit the file here, then open a pull request in the SDK repository with the same change. The "Generate Fern SDKs" workflow warns while the two copies differ.

Fern writes the Python clients to `base_client.py`. `client.py` extends them and is ours.

Never edit a generated file: Fern overwrites it. List every new hand-written file in `.fernignore`.

`packages/sdk/test/fern-sdk-contract.test.ts` checks both signature helpers against the signatures `@peal/server` sends. The client tests run in the SDK repositories, against the real generated clients.
