# Hand-written SDK files

Fern generates [`peal-typescript-sdk`](https://github.com/peal-social/peal-typescript-sdk) and [`peal-python-sdk`](https://github.com/peal-social/peal-python-sdk) from `sdk-config.yml` and `openapi/openapi.json`. The files here add what Fern can't generate:

- signature checks for webhooks (`constructEvent`, `construct_event`)
- the `PEAL_BASE_URL` environment variable
- a TypeScript client that needs no options

Each SDK repository lists its copies in `.fernignore`, so Fern leaves them alone.

| File here                             | File in the SDK repository           |
| ------------------------------------- | ------------------------------------ |
| `typescript/.fernignore`              | `.fernignore`                        |
| `typescript/index.ts.template`        | `src/index.ts`                       |
| `typescript/PealClient.ts.template`   | `src/wrapper/PealClient.ts`          |
| `typescript/webhooks.ts`              | `src/wrapper/webhooks.ts`            |
| `typescript/wrapper.test.ts.template` | `tests/unit/custom/wrapper.test.ts`  |
| `python/.fernignore`                  | `.fernignore`                        |
| `python/wrapper.py`                   | `src/peal_social/wrapper.py`         |
| `python/webhooks_custom.py`           | `src/peal_social/webhooks_custom.py` |
| `python/test_wrapper.py`              | `tests/custom/test_wrapper.py`       |

## Change one

Edit the file here, then open a pull request in the SDK repository with the same change. The "Generate Fern SDKs" workflow warns while the two copies differ.

The generated Python `__init__.py` exports the clients from `wrapper.py`, through `additionalInitExports` in `sdk-config.yml`.

`packages/sdk/test/fern-sdk-contract.test.ts` checks both signature helpers against the signatures `@peal/server` sends. The two wrapper tests run in the SDK repositories, against the real generated clients.
