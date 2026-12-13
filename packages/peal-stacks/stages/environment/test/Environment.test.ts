import { createHash } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { type Recorded, recordStack } from "peal-stacks-account/Recording";
import { backupCopyLockDays, backupCopyRetentionDays } from "../src/Buckets.ts";
import { environment } from "../src/Environment.ts";
import { type EnvironmentSettings, environmentSettings, hostnameKeys } from "../src/Settings.ts";

/** The Account stack's outputs, synthetic. */
const account = {
  zoneId: "zone-synthetic",
  linkZoneId: "link-zone-synthetic",
  ownerPolicyId: "owner-policy",
  publicCallbacksPolicyId: "callbacks-policy",
};

const record = (settings: EnvironmentSettings) =>
  recordStack(environment(settings, account), {
    stack: "Environment",
    stage: settings.environment,
  });

const byId = (recorded: ReadonlyArray<Recorded>, id: string) =>
  recorded.find((resource) => resource.id === id);

/** The props of the resource of this id: the test fails when the stack made none. */
const propsOf = (recorded: ReadonlyArray<Recorded>, id: string) => {
  const found = byId(recorded, id);
  if (found === undefined) throw new Error(`the stack made no ${id}`);
  return found.props;
};

const { sandbox, production } = environmentSettings;

describe("the sandbox's stage", () => {
  it.effect("gives the tunnel's token, the buckets, their keys and the uptime token", () =>
    Effect.gen(function* () {
      const { output } = yield* record(sandbox);
      const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

      assert.strictEqual(output.tunnelId, "Tunnel-id");
      assert.strictEqual(Redacted.value(output.tunnelToken), "Tunnel-token-synthetic");
      assert.deepStrictEqual(output.accessAud, {
        app: "AccessApp-aud",
        ssh: "AccessSsh-aud",
      });
      assert.strictEqual(
        output.r2Endpoint,
        "https://account-synthetic.eu.r2.cloudflarestorage.com",
      );
      assert.strictEqual(output.media.bucket, "peal-sandbox-media");
      assert.strictEqual(output.media.key.accessKeyId, "KeyMedia-id");
      // The secret access key is the SHA-256 of the token's value.
      assert.strictEqual(
        Redacted.value(output.media.key.secretAccessKey),
        sha256("KeyMedia-value-synthetic"),
      );
      assert.strictEqual(output.backups.bucket, "peal-sandbox-backups");
      assert.strictEqual(output.blog.bucket, "peal-sandbox-blog");
      assert.isUndefined(output.backupCopy);
      assert.strictEqual(output.uptimeAccessToken?.clientId, "UptimeToken-client-id");
      assert.isUndefined(output.docsTurnstile);
    }),
  );
});

describe("production's stage", () => {
  it.effect("makes no service token: the uptime server's checks of it are public", () =>
    Effect.gen(function* () {
      const { output, recorded } = yield* record(production);

      assert.isUndefined(byId(recorded, "UptimeToken"));
      assert.isUndefined(output.uptimeAccessToken);
      assert.deepStrictEqual(output.accessAud, {
        admin: "AccessAdmin-aud",
        blog: "AccessBlog-aud",
        ssh: "AccessSsh-aud",
      });
    }),
  );
});

describe("who Access lets in", () => {
  type Application = {
    readonly destinations: ReadonlyArray<{ readonly uri: string }>;
    readonly policies: ReadonlyArray<{ readonly id: string; readonly precedence: number }>;
  };
  /** Each Access application's policies, in order, and the addresses it covers. */
  const applications = (recorded: ReadonlyArray<Recorded>) =>
    Object.fromEntries(
      recorded
        .values()
        .filter((resource) => resource.id.startsWith("Access"))
        .map((resource) => {
          const { destinations, policies } = resource.props as Application;
          return [
            resource.id,
            {
              policies: policies.map((policy) => policy.id),
              uris: destinations.map((destination) => destination.uri),
            },
          ];
        }),
    );
  const owner = "owner-policy";
  const callbacks = "callbacks-policy";

  it.effect(
    "keeps the sandbox to the owner and the uptime token, and opens only the callbacks",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record(sandbox);

        assert.deepStrictEqual(applications(recorded), {
          AccessSsh: { policies: [owner], uris: ["sandbox-ssh.peal.social"] },
          AccessApp: {
            policies: [owner, "UptimeServiceAuth-id"],
            uris: [
              "sandbox.peal.social",
              "sandbox-site.peal.social",
              "sandbox-docs.peal.social",
              "sandbox.peal.link",
            ],
          },
          AccessCallbacks: {
            policies: [callbacks],
            uris: [
              "sandbox.peal.social/api/channels/oauth",
              "sandbox.peal.social/api/stripe/events",
              "sandbox.peal.social/api/auth/stripe/webhook",
              "sandbox.peal.social/api/stripe/meter-errors",
              "sandbox.peal.social/api/data-deletion",
              "sandbox.peal.social/api/platform-events",
            ],
          },
          AccessClientErrors: {
            policies: [callbacks],
            uris: ["sandbox.peal.social/api/client-errors"],
          },
          AccessEmailAssets: {
            policies: [callbacks],
            uris: ["sandbox.peal.social/api/email-assets"],
          },
        });
        // The uptime policy lets in its service token and nothing else.
        assert.deepStrictEqual(propsOf(recorded, "UptimeServiceAuth"), {
          name: "Peal sandbox uptime checks",
          decision: "non_identity",
          include: [{ serviceToken: { tokenId: "UptimeToken-id" } }],
        });
      }),
  );

  it.effect("keeps production's SSH, admin and blog admin to the owner alone", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(production);

      assert.deepStrictEqual(applications(recorded), {
        AccessSsh: { policies: [owner], uris: ["ssh.peal.social"] },
        AccessAdmin: {
          policies: [owner],
          uris: [
            "app.peal.social/api/auth/admin",
            "app.peal.social/api/admin",
            "app.peal.social/admin",
            "app.peal.social/en/admin",
            "app.peal.social/fr/admin",
          ],
        },
        AccessBlog: { policies: [owner], uris: ["peal.social/_emdash"] },
        AccessBlogMedia: { policies: [callbacks], uris: ["peal.social/_emdash/api/media/file"] },
      });
    }),
  );
});

describe("an environment's protection", () => {
  it.effect("protects the tunnel, its host names and the buckets, as Pulumi did", () =>
    Effect.gen(function* () {
      for (const settings of [sandbox, production]) {
        const { recorded } = yield* record(settings);
        const protectedIds = recorded
          .filter((resource) => resource.removalPolicy === "protect")
          .map((resource) => resource.id)
          .toSorted();

        assert.deepStrictEqual(protectedIds, [
          "BucketBackups",
          "BucketBlog",
          "BucketMedia",
          "Hostname-app",
          "Hostname-docs",
          "Hostname-short-links",
          "Hostname-site",
          "Hostname-ssh",
          ...(settings.sshTunnel === "none" ? [] : ["SshTunnel"]),
          "Tunnel",
        ]);
      }
    }),
  );

  it.effect(
    "leaves a retired host name unprotected, with no Access application or route behind it",
    () =>
      Effect.gen(function* () {
        // No stage retires a name today: a synthetic one proves the way out.
        for (const settings of [sandbox, production]) {
          assert.deepStrictEqual(settings.retiredHostnames, {});
          const { recorded } = yield* record({
            ...settings,
            retiredHostnames: { old: "retired-synthetic" },
          });
          const named = (resource: Recorded) =>
            JSON.stringify(resource.props).includes(`retired-synthetic.${settings.domain}`);

          assert.strictEqual(byId(recorded, "Hostname-old")?.removalPolicy, "destroy");
          assert.deepStrictEqual(
            recorded.filter(named).map((resource) => resource.id),
            ["Hostname-old"],
          );
        }
      }),
  );
});

describe("SSH's own tunnel", () => {
  const hostnameSsh = (recorded: ReadonlyArray<Recorded>) =>
    (propsOf(recorded, "Hostname-ssh") as { readonly content: string }).content;
  const mainRoutes = (recorded: ReadonlyArray<Recorded>) =>
    (
      propsOf(recorded, "TunnelRoutes") as {
        readonly ingress: ReadonlyArray<{ readonly hostname: string }>;
      }
    ).ingress.map((rule) => rule.hostname);

  it.effect("serves the sandbox's SSH name, the way production will be reached", () =>
    Effect.gen(function* () {
      const { output, recorded } = yield* record(sandbox);

      assert.strictEqual(sandbox.sshTunnel, "serving");
      assert.isDefined(byId(recorded, "SshTunnel"));
      assert.isDefined(output.sshTunnelToken);
      assert.strictEqual(hostnameSsh(recorded), "SshTunnel-id.cfargotunnel.com");
      assert.notInclude(mainRoutes(recorded), "sandbox-ssh.peal.social");
    }),
  );

  it.effect("is none where the settings say so: no tunnel, the SSH name on the main one", () =>
    Effect.gen(function* () {
      const { output, recorded } = yield* record({ ...sandbox, sshTunnel: "none" });

      assert.isUndefined(byId(recorded, "SshTunnel"));
      assert.isUndefined(output.sshTunnelToken);
      assert.strictEqual(hostnameSsh(recorded), "Tunnel-id.cfargotunnel.com");
    }),
  );

  it.effect("stands by: made, with its token, while the SSH name stays on the main tunnel", () =>
    Effect.gen(function* () {
      const { output, recorded } = yield* record({
        ...production,
        sshTunnel: "standby",
      });

      assert.strictEqual(output.sshTunnelId, "SshTunnel-id");
      assert.strictEqual(
        Redacted.value(output.sshTunnelToken ?? Redacted.make("")),
        "SshTunnel-token-synthetic",
      );
      assert.strictEqual(hostnameSsh(recorded), "Tunnel-id.cfargotunnel.com");
    }),
  );

  it.effect("once serving, takes the SSH name, and the main tunnel's routes leave SSH out", () =>
    Effect.gen(function* () {
      const serving = {
        ...production,
        sshTunnel: "serving",
      } as const;
      const { recorded } = yield* record(serving);

      assert.strictEqual(hostnameSsh(recorded), "SshTunnel-id.cfargotunnel.com");
      assert.notInclude(mainRoutes(recorded), "ssh.peal.social");
      assert.include(mainRoutes(recorded), "app.peal.social");
      // `app` stays on the main tunnel; `site` and `docs` are originless proxied AAAA 100:: records for Workers.
      assert.strictEqual(
        (propsOf(recorded, "Hostname-app") as { readonly content: string }).content,
        "Tunnel-id.cfargotunnel.com",
      );
      assert.strictEqual(
        (propsOf(recorded, "Hostname-site") as { readonly type: string }).type,
        "AAAA",
      );
      assert.strictEqual(
        (propsOf(recorded, "Hostname-site") as { readonly content: string }).content,
        "100::",
      );
      assert.strictEqual(
        (propsOf(recorded, "Hostname-docs") as { readonly type: string }).type,
        "AAAA",
      );
      assert.strictEqual(
        (propsOf(recorded, "Hostname-docs") as { readonly content: string }).content,
        "100::",
      );
      assert.isUndefined(byId(recorded, "CliHost"));
    }),
  );

  it.effect("carries only the SSH name to the host's sshd, behind the ssh application", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(production);

      assert.deepStrictEqual(byId(recorded, "SshTunnelRoutes")?.props, {
        tunnelId: "SshTunnel-id",
        ingress: [
          {
            hostname: "ssh.peal.social",
            service: "ssh://127.0.0.1:22",
            originRequest: {
              access: {
                required: true,
                teamName: "winter-resonance-b4ec",
                audTag: ["AccessSsh-aud"],
              },
            },
          },
        ],
        catchAllService: "http_status:404",
      });
    }),
  );
});

describe("the backup copy, with its setting on", () => {
  const withCopy = { ...sandbox, backupCopy: true };

  it.effect("is a private bucket of its own, in the EU, protected", () =>
    Effect.gen(function* () {
      const { output, recorded } = yield* record(withCopy);
      const bucket = byId(recorded, "BucketBackupCopy");

      assert.strictEqual(bucket?.removalPolicy, "protect");
      assert.strictEqual(output.backupCopy?.bucket, "peal-sandbox-backup-copy");
      assert.strictEqual(output.backupCopy?.key.accessKeyId, "KeyBackupCopy-id");
    }),
  );

  it.effect("locks every object for 35 days, and deletes copies after 49", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(withCopy);

      assert.deepStrictEqual(byId(recorded, "BucketBackupCopy")?.props, {
        name: "peal-sandbox-backup-copy",
        jurisdiction: "eu",
        lifecycleRules: [
          {
            id: "abort-incomplete-uploads",
            enabled: true,
            prefix: "",
            abortMultipartUploadsTransition: {
              condition: { type: "Age", maxAge: 86_400 },
            },
          },
          {
            id: "expire-copies",
            enabled: true,
            prefix: "",
            deleteObjectsTransition: {
              condition: { type: "Age", maxAge: 49 * 86_400 },
            },
          },
        ],
        locks: [
          {
            id: "lock-every-copy",
            enabled: true,
            prefix: "",
            condition: { type: "Age", maxAgeSeconds: 35 * 86_400 },
          },
        ],
      });
    }),
  );

  it("keeps the lock 14 days above the copy's refresh, and below the lifecycle", () => {
    // A copy is made again once it is 21 days old.
    const refreshDays = 21;

    assert.strictEqual(backupCopyLockDays - refreshDays, 14);
    assert.isBelow(backupCopyLockDays, backupCopyRetentionDays);
  });

  it.effect("gives it a key of its own, for its bucket alone", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(withCopy);

      assert.deepStrictEqual(byId(recorded, "KeyBackupCopy")?.props, {
        name: "peal-sandbox-backup-copy-key",
        policies: [
          {
            effect: "allow",
            permissionGroups: [{ id: "2efd5506f9c8494dacb1fa10a3e7d5b6" }],
            resources: {
              "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-sandbox-backup-copy": "*",
            },
          },
        ],
      });
    }),
  );
});

describe("the stages", () => {
  it("take first-level labels for host names, or @ for the bare domain", () => {
    for (const settings of [sandbox, production]) {
      for (const label of hostnameKeys.map((key) => settings.hostnames[key])) {
        assert.match(label, /^(?:@|[a-z\d](?:[a-z\d-]*[a-z\d])?)$/u);
      }
    }
  });
});
