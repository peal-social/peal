# Agent instructions

[Fern](https://buildwithfern.com) generates most of this repository from Peal's OpenAPI document, and rewrites it when the API changes. Edit only the files listed in `.fernignore`: `README.md`, `src/index.ts`, `src/wrapper/` and `tests/custom/`.

To change anything else, change [`packages/sdk`](https://github.com/peal-social/peal/tree/main/packages/sdk) in peal-social/peal. The hand-written files here are copies of the ones in its `fern/custom/typescript` folder, so change them there too.

When a regeneration breaks the build, fix the hand-written files. Never patch the generated ones.

Before you open a pull request, run:

```bash
pnpm install
pnpm build
pnpm test
```
