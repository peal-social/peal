import * as Iam from "@distilled.cloud/scaleway/unstable/iam_v1alpha1";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { sha256Hex } from "../Sha256.ts";
import type { Providers } from "./Providers.ts";

export interface SshKeyProps {
  /** The key's name in the hosting company's project. */
  readonly name: string;
  /** The OpenSSH public key, one line. */
  readonly publicKey: string;
  /** The project the server belongs to (`Server`'s `projectId`). */
  readonly projectId: string;
}

export interface SshKeyAttributes {
  /** The hosting company's id of the key, which an install names. */
  readonly sshKeyId: string;
  readonly name: string;
  readonly publicKey: string;
  readonly projectId: string;
  readonly fingerprint: string | undefined;
}

/**
 * An administrator's SSH key registered with the hosting company's project
 * (Scaleway's IAM). It is the one SSH setting the Dedibox API has: an
 * install (`installServer`'s `ssh_key_ids`, from the console or the API)
 * writes the keys it names into the new system. Registering a key changes
 * nothing on a running server, whose keys the host's configuration writes
 * (`Host/Steps.ts`, `admin-keys`).
 *
 * @resource
 */
export interface SshKey extends Resource<
  "Peal.Dedibox.SshKey",
  SshKeyProps,
  SshKeyAttributes,
  never,
  Providers
> {}

export const SshKey = Resource<SshKey>("Peal.Dedibox.SshKey");

/** The key's type and body, without its comment: what the hosting company compares. */
export const keyBodyOf = (publicKey: string): string =>
  publicKey.trim().split(/\s+/).slice(0, 2).join(" ");

/**
 * A short, stable name for a key, from its body: a key keeps its logical id
 * and its name whatever its place in `PEAL_ADMIN_SSH_PUBLIC_KEYS`.
 */
export const keyLabelOf = (publicKey: string): Effect.Effect<string> =>
  Effect.map(sha256Hex(keyBodyOf(publicKey)), (hex) => hex.slice(0, 12));

/**
 * The registered key this resource is: the one it made (by id), else one of
 * its name holding the same key (a state lost or a key added by hand),
 * else none.
 */
export const matchingKey = (
  observed: ReadonlyArray<Iam.SSHKey>,
  wanted: Pick<SshKeyProps, "name" | "publicKey">,
  knownId: string | undefined,
): Iam.SSHKey | undefined =>
  observed.find((key) => knownId !== undefined && key.id === knownId) ??
  observed.find(
    (key) =>
      key.name === wanted.name && keyBodyOf(key.public_key ?? "") === keyBodyOf(wanted.publicKey),
  );

const attributesOf = (key: Iam.SSHKey, props: SshKeyProps): SshKeyAttributes => ({
  sshKeyId: key.id ?? "",
  name: key.name ?? props.name,
  publicKey: props.publicKey,
  projectId: props.projectId,
  fingerprint: key.fingerprint,
});

const keysOf = (projectId: string) =>
  Iam.listSSHKeys.items({ project_id: projectId }).pipe(
    Stream.runCollect,
    Effect.map((keys) => Array.from(keys)),
  );

export const SshKeyProvider = () =>
  Provider.succeed(
    SshKey,
    SshKey.Provider.of({
      stables: ["sshKeyId", "projectId"],
      diff: Effect.fn(function* ({ news, olds }) {
        if (!isResolved(news)) return undefined;
        // A registered key's body cannot change, nor its project.
        if (
          news.projectId !== olds.projectId ||
          keyBodyOf(news.publicKey) !== keyBodyOf(olds.publicKey)
        ) {
          return { action: "replace" } as const;
        }
        return undefined;
      }),
      reconcile: Effect.fn(function* ({ news, output }) {
        // Observe: the project's keys now.
        const existingKeys = yield* keysOf(news.projectId);
        const found = matchingKey(existingKeys, news, output?.sshKeyId);
        if (found === undefined) {
          const made = yield* Iam.createSSHKey({
            name: news.name,
            public_key: news.publicKey,
            project_id: news.projectId,
          });
          return attributesOf(made, news);
        }
        // Sync: only its name and whether it is on can change.
        if (found.name !== news.name || found.disabled === true) {
          const updated = yield* Iam.updateSSHKey({
            ssh_key_id: found.id ?? "",
            name: news.name,
            disabled: false,
          });
          return attributesOf(updated, news);
        }

        return attributesOf(found, news);
      }),
      delete: Effect.fn(function* ({ output }) {
        yield* Iam.deleteSSHKey({ ssh_key_id: output.sshKeyId }).pipe(
          Effect.catchTag("ResourceNotFoundError", () => Effect.void),
        );
      }),
      list: () => Effect.succeed([]),
    }),
  );
