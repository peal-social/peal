import { BunRuntime, BunServices } from "@effect/platform-bun";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { PEAL_CLOUD_OPERATOR_FOOTER } from "../src/layout.ts";
import { renderEmail } from "../src/templates.ts";
import { emailFixtures } from "../test/fixtures.ts";

const LOGO = "assets/email/peal-mark-v1.png";

/** Writes every email to `.local/emails/`, as sent by Peal Cloud, to open in a browser. */
const writePreviews = Effect.gen(function* writePreviews() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dir, "../../..");
  const outDir = path.join(root, ".local/emails");
  const links: string[] = [];

  yield* fs.makeDirectory(path.join(outDir, path.dirname(LOGO)), {
    recursive: true,
  });
  yield* fs.copyFile(
    path.join(root, "packages/app/public", LOGO),
    path.join(outDir, LOGO)
  );

  for (const [name, email] of Object.entries(emailFixtures)) {
    const { html, subject, text } = renderEmail(email, {
      appUrl: "https://app.peal.social",
      operatorFooter: PEAL_CLOUD_OPERATOR_FOOTER,
    });

    yield* fs.writeFileString(
      path.join(outDir, `${name}.html`),
      html.replace(`https://app.peal.social/${LOGO}`, LOGO)
    );
    yield* fs.writeFileString(
      path.join(outDir, `${name}.txt`),
      `Subject: ${subject}\n\n${text}\n`
    );
    links.push(
      `<li><a href="${name}.html">${name}</a> (<a href="${name}.txt">text</a>)</li>`
    );
  }

  const index = path.join(outDir, "index.html");
  yield* fs.writeFileString(index, `<ul>${links.join("")}</ul>`);
  yield* Console.log(`Wrote ${String(links.length)} emails: ${index}`);
});

BunRuntime.runMain(writePreviews.pipe(Effect.provide(BunServices.layer)));
