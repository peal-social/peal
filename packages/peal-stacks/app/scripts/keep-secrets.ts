// Keeps a server's stage's own secrets in Proton Pass, so losing the
// stack's state loses nothing: the item `App stack · <stage>` in the vault
// `Peal` (`PEAL_PASS_VAULT` names another), in the stage's folder
// (`Sandbox`, `Production`), one hidden field per setting, named as the
// setting.
//
//   bun scripts/keep-secrets.ts <sandbox|production> [--with-given]
//   bun scripts/keep-secrets.ts <sandbox|production> --new
//
// Run it from this package with `pass-cli login` done. With `--new`, before
// a stage's first deploy, it makes the stage's own secrets
// (`StageSecrets.ts`, 32 random bytes each, in each setting's form) on this
// machine, straight into the item: the deploy then gives them all
// (`production.pass.env`), and the stack generates none.
//
// Otherwise, after a deploy, with the `peal` profile's credentials, each value is the one the stage runs
// with: what the stack generated, read from its state (`alchemy state read
// App/<stage>/<id> --reveal`) and put in the setting's form; with
// `--with-given`, also what the deploy's environment gives (it wins over
// the generated one at deploy), so export the stage's settings as the
// deploy does. A setting with neither is left out (the blog's key on a
// stage without the blog).
//
// The values go from Alchemy's answer to `pass-cli`'s standard input and
// nowhere else: nothing is written to a file, and the script prints the
// item's title and each field's name and source only. It refuses an item
// that exists already: delete it in Proton Pass first to write it again.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as Schema from "effect/Schema";
import { stageSecrets } from "peal-server/Docker/StageSecrets";
import { emdashKeyOf } from "../src/Blog.ts";

interface Kept {
  /** The setting, the field's name. */
  readonly name: string;
  /** The `Alchemy.Random` that holds its bytes in the stack's state. */
  readonly random: string;
  /** The setting's text from the 32 random bytes as hex. */
  readonly format: (hex: string) => string;
}

const kept: ReadonlyArray<Kept> = [
  ...stageSecrets,
  // pgBackRest's passphrase (`peal-server/Docker/Postgres`, `BackupSettings`).
  { name: "PEAL_BACKUP_CIPHER_PASS", random: "BackupCipherPass", format: (hex) => hex },
  // EmDash's key, where the stage runs the blog (`src/Blog.ts`).
  { name: "PEAL_BLOG_ENCRYPTION_KEY", random: "BlogEncryptionKey", format: emdashKeyOf },
];

const folders = { sandbox: "Sandbox", production: "Production" } as const;

const argv = process.argv.slice(2);
const stage = argv[0];
if (stage !== "sandbox" && stage !== "production") {
  console.error("usage: bun scripts/keep-secrets.ts <sandbox|production> [--with-given]");
  process.exit(2);
}
const withGiven = argv.includes("--with-given");
const fresh = argv.includes("--new");
const vault = process.env["PEAL_PASS_VAULT"] || "Peal";
const title = `App stack · ${stage}`;

const passCli = (args: ReadonlyArray<string>, input?: string) =>
  spawnSync("pass-cli", args, {
    input,
    encoding: "utf8",
    timeout: 60_000,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });

if (passCli(["info"]).status !== 0) {
  console.error("pass-cli is not signed in: run `pass-cli login` first.");
  process.exit(2);
}
if (passCli(["item", "view", "--vault-name", vault, "--item-title", title, "--field", "BETTER_AUTH_SECRET"]).status === 0) {
  console.error(`"${title}" exists already in the vault "${vault}": delete it in Proton Pass first to write it again.`);
  process.exit(2);
}

// `pass-cli folder list` prints `- <name>: <id>` per folder.
const folderId = passCli(["folder", "list", "--vault-name", vault])
  .stdout.split("\n")
  .map((line) => /^- (?<name>[^:]+): (?<id>\S+)$/u.exec(line.trim())?.groups)
  .find((groups) => groups?.["name"] === folders[stage])?.["id"];
if (folderId === undefined) {
  console.error(`No folder "${folders[stage]}" in the vault "${vault}".`);
  process.exit(2);
}

// An `Alchemy.Random`'s record, revealed: its bytes as hex under `attr.text`.
const RandomRecordSchema = Schema.Struct({
  attr: Schema.Struct({ text: Schema.Struct({ __redacted__: Schema.String }) }),
});
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(RandomRecordSchema));

/** The random's bytes as hex, from the stack's state, or nothing when the stage has no such record. */
const generatedHex = (random: string): string | undefined => {
  let answer: string;
  try {
    answer = execFileSync(
      "alchemy",
      ["state", "read", `App/${stage}/${random}`, "--reveal", "--profile", "peal", "--backend", "cloudflare", "--no-input"],
      { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "ignore"] },
    );
  } catch {
    return undefined;
  }
  const record = decodeRecord(answer);
  if (record._tag === "None") throw new Error(`The state's record ${random} has no hex text: nothing written.`);
  const hex = record.value.attr.text.__redacted__;
  if (!/^[0-9a-f]{64}$/u.test(hex)) throw new Error(`The state's record ${random} is not 32 bytes of hex: nothing written.`);
  return hex;
};

const fields: Array<{ field_name: string; field_type: "hidden"; value: string }> = [];
for (const secret of fresh ? stageSecrets : []) {
  fields.push({ field_name: secret.name, field_type: "hidden", value: secret.format(randomBytes(32).toString("hex")) });
  console.log(`${secret.name}: made now`);
}
for (const secret of fresh ? [] : kept) {
  const given = process.env[secret.name];
  if (given !== undefined && given !== "") {
    if (withGiven) {
      fields.push({ field_name: secret.name, field_type: "hidden", value: given });
      console.log(`${secret.name}: from the deploy's environment`);
    } else {
      console.log(`${secret.name}: given by the deploy's environment, left out (--with-given keeps it)`);
    }
    continue;
  }
  const hex = generatedHex(secret.random);
  if (hex === undefined) {
    console.log(`${secret.name}: not in the stage's state, left out`);
    continue;
  }
  fields.push({ field_name: secret.name, field_type: "hidden", value: secret.format(hex) });
  console.log(`${secret.name}: generated, from the stack's state`);
}
if (fields.length === 0) {
  console.error("Nothing to keep: no field.");
  process.exit(1);
}

const template = {
  title,
  note: `The App stack's own secrets of the ${stage} stage, by setting name (packages/peal-stacks/app/scripts/keep-secrets.ts). A deploy given them keeps them (CUTOVER.md).`,
  sections: [{ section_name: "Settings", fields }],
  extra_fields: [],
};
const created = passCli(
  ["item", "create", "custom", "--vault-name", vault, "--folder-id", folderId, "--from-template", "-"],
  JSON.stringify(template),
);
if (created.status !== 0) {
  console.error(`pass-cli refused the item (exit ${created.status}).`);
  process.exit(1);
}
console.log(`Kept "${title}" in the vault "${vault}", folder ${folders[stage]}: ${fields.map((field) => field.field_name).join(", ")}.`);
