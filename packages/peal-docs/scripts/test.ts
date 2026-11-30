// Runs the tests of scripts/ but those parked in ./parked.ts.
import { $ } from "bun";

import { parkedTests } from "./parked.ts";

const escaped = (name: string): string =>
  name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);

const pattern = `^(?!(?:${parkedTests.map(escaped).join("|")})$)`;

const { exitCode } = await $`bun test scripts --test-name-pattern ${pattern}`
  .cwd(`${import.meta.dirname}/..`)
  .nothrow();

process.exit(exitCode);
