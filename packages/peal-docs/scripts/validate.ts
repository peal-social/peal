// Runs `blume validate --strict` and fails on any diagnostic but those
// parked in ./parked.ts, which it counts.
import { $ } from "bun";
import { Schema } from "effect";

import { parkedDiagnostics } from "./parked.ts";

const decodeReport = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      diagnostics: Schema.Array(
        Schema.Struct({ code: Schema.String, message: Schema.String })
      ),
    })
  )
);

const run = await $`bun x blume validate --strict --json`
  .cwd(`${import.meta.dirname}/..`)
  .quiet()
  .nothrow();

const { diagnostics } = decodeReport(run.stdout.toString());

const isParked = (diagnostic: {
  readonly code: string;
  readonly message: string;
}): boolean =>
  parkedDiagnostics.some(
    (parked) =>
      parked.code === diagnostic.code && parked.message.test(diagnostic.message)
  );

const failing = diagnostics.filter((diagnostic) => !isParked(diagnostic));

for (const diagnostic of failing) {
  process.stderr.write(`${diagnostic.code} ${diagnostic.message}\n`);
}

process.stdout.write(
  `blume validate: ${failing.length} error(s), ${diagnostics.length - failing.length} parked\n`
);

process.exit(
  failing.length > 0 || (run.exitCode !== 0 && diagnostics.length === 0) ? 1 : 0
);
