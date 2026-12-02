// `bun nx run peal-n8n-e2e:e2e`: the n8n node in a real n8n, against the
// server's local entry (`n8n.ts`). It needs `@distilled.cloud/n8n`: until
// distilled's registry serves it at the pinned commit, the run says so and
// skips (scripts/sdk.ts).
import { sdk, sdkInstalled } from "../scripts/sdk.ts";

if (sdkInstalled()) {
  await import("./n8n.ts");
} else {
  process.stdout.write(
    `Skipped: ${sdk} is not installed. distilled's registry does not serve it at the commit the workspace pins yet; scripts/upstream-builds.ts adds it once it does.\n`
  );
}
