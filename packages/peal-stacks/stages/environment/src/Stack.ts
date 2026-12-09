import * as Alchemy from "alchemy";
import type * as Redacted from "effect/Redacted";
import type { EnvironmentStage } from "./Settings.ts";

/** A bucket's S3 key: an account token limited to reading and writing it. */
export interface BucketKey {
  readonly accessKeyId: string;
  readonly secretAccessKey: Redacted.Redacted<string>;
}

/** A bucket and its key. */
export interface BucketWithKey {
  readonly bucket: string;
  readonly key: BucketKey;
}

/**
 * What an Environment stage gives the stacks after it (the App stack): the
 * tunnel's token for its connector, the buckets, their endpoint and keys,
 * the audience tags cloudflared checks, the uptime server's
 * service token on an environment behind Access, and the docs' Turnstile
 * keys. The secrets stay `Redacted`, in the stack's encrypted state.
 */
export interface EnvironmentOutputs {
  readonly tunnelId: string;
  readonly tunnelToken: Redacted.Redacted<string>;
  /** SSH's own tunnel, where the environment has one (`sshTunnel`), whose connector this stack runs. */
  readonly sshTunnelId: string | undefined;
  readonly sshTunnelToken: Redacted.Redacted<string> | undefined;
  readonly accessAud: Readonly<Record<string, string>>;
  readonly r2Endpoint: string;
  readonly media: BucketWithKey;
  readonly backups: BucketWithKey;
  readonly blog: BucketWithKey;
  readonly backupCopy: BucketWithKey | undefined;
  readonly uptimeAccessToken:
    | {
        readonly clientId: string;
        readonly clientSecret: Redacted.Redacted<string> | undefined;
        readonly expiresAt: string | undefined;
      }
    | undefined;
  readonly docsTurnstile:
    | {
        readonly siteKey: string;
        readonly secretKey: Redacted.Redacted<string>;
      }
    | undefined;
  readonly billing?:
    | {
        readonly portalConfiguration: string;
        readonly webhookSecret: Redacted.Redacted<string> | undefined;
        readonly meterWebhookSecret: Redacted.Redacted<string> | undefined;
      }
    | undefined;
}

/** The typed handle of the Environment stack (`yield* Environment.stage.sandbox`). */
export class Environment extends Alchemy.Stack<Environment, EnvironmentOutputs, EnvironmentStage>()(
  "Environment",
) {}
