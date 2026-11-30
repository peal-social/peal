import { createHash } from "node:crypto";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { type EnvironmentSettings, hostOf } from "./Settings.ts";

/** Cloudflare's permission group "Workers R2 Storage Bucket Item Write". */
export const bucketItemWrite = "2efd5506f9c8494dacb1fa10a3e7d5b6";

/** Every bucket is in R2's EU jurisdiction. */
export const jurisdiction = "eu";

/**
 * The backup copy: how long the lock keeps every object from an overwrite
 * or a deletion, whoever holds a key, the server's included; and when the
 * lifecycle deletes an object, longer than the lock. The Ansible project's
 * peal_backup role copies a file again once its copy is 21 days old, so a
 * 35-day lock keeps 14 days more at least; 7 weeks lets a copy outlive the
 * refresh that replaces it.
 */
export const backupCopyLockDays = 35;
export const backupCopyRetentionDays = 49;

const day = 86_400;

/** Abort the parts of an upload left unfinished after `days`. */
export const abortIncompleteUploads = (id: string, days: number) => ({
  id,
  enabled: true,
  prefix: "",
  abortMultipartUploadsTransition: {
    condition: { type: "Age" as const, maxAge: days * day },
  },
});

/** Delete what is under `prefix` once `days` old. */
export const expire = (id: string, prefix: string, days: number) => ({
  id,
  enabled: true,
  prefix,
  deleteObjectsTransition: {
    condition: { type: "Age" as const, maxAge: days * day },
  },
});

/**
 * Browsers upload media straight to the bucket, and the editor's preview
 * reads it there (the rule peal-server:media-cors wrote).
 */
export const uploadRule = (origin: string) => ({
  allowedMethods: ["GET" as const, "PUT" as const],
  allowedOrigins: [origin],
  allowedHeaders: ["content-type", "if-none-match", "range"],
  exposeHeaders: ["accept-ranges", "content-length", "content-range"],
  maxAgeSeconds: 3600,
});

/** The blog's admin uploads with a presigned PUT, signed with the type. */
export const blogUploadRule = (origin: string) => ({
  allowedMethods: ["PUT" as const],
  allowedOrigins: [origin],
  allowedHeaders: ["content-type"],
  maxAgeSeconds: 3600,
});

/** The physical name of an environment's bucket. */
export const bucketName = (environment: string, kind: string) =>
  `peal-${environment}-${kind}`;

/**
 * An environment's buckets, each with a key of its own. A bucket is
 * protected: a plan that would delete or replace it fails, and R2 refuses
 * to delete one that holds objects anyway.
 */
export const buckets = (settings: EnvironmentSettings) =>
  Effect.gen(function* () {
    const { accountId } = yield* yield* Cloudflare.CloudflareEnvironment;
    const env = settings.environment;
    const host = (label: string) => hostOf(settings, label);

    // An R2 key is an account token: its id is the access key id, the
    // SHA-256 of its value the secret access key. It reads, writes and
    // deletes objects of its bucket alone, and cannot change the bucket's
    // settings, its lock and lifecycle rules included.
    const keyOf = (id: string, bucket: Cloudflare.R2.Bucket, kind: string) =>
      Effect.gen(function* () {
        const token = yield* Cloudflare.ApiToken.AccountApiToken(id, {
          // Named from the bucket's output, so the token waits for its bucket.
          name: Output.interpolate`${bucket.bucketName}-key`,
          policies: [
            {
              effect: "allow",
              permissionGroups: [{ id: bucketItemWrite }],
              resources: {
                [`com.cloudflare.edge.r2.bucket.${accountId}_${jurisdiction}_${bucketName(env, kind)}`]:
                  "*",
              },
            },
          ],
        });
        return {
          accessKeyId: token.tokenId,
          secretAccessKey: token.value.pipe(
            Output.map((value) =>
              Redacted.make(
                createHash("sha256").update(Redacted.value(value)).digest("hex")
              )
            )
          ),
        };
      });

    const media = yield* Cloudflare.R2.Bucket("BucketMedia", {
      name: bucketName(env, "media"),
      jurisdiction,
      lifecycleRules: [
        abortIncompleteUploads("abort-incomplete-uploads", 1),
        // The erasure ledger, which the server prunes itself: a second
        // guard. Its prefix must stay exactly erasures/.
        expire("expire-erasures", "erasures/", 42),
      ],
      cors: [uploadRule(`https://${host(settings.hostnames.app)}`)],
    }).pipe(RemovalPolicy.protect());

    // Never an expiry on the backups: pgBackRest keeps its own retention.
    const backups = yield* Cloudflare.R2.Bucket("BucketBackups", {
      name: bucketName(env, "backups"),
      jurisdiction,
      lifecycleRules: [
        abortIncompleteUploads("Default Multipart Abort Rule", 7),
      ],
    }).pipe(RemovalPolicy.protect());

    // The blog's media: a bucket of its own, as EmDash has no key prefix and
    // the server's sweeps own the media bucket. Private: the blog reads its
    // files back itself. Its admin runs on the site's host name.
    const blog = yield* Cloudflare.R2.Bucket("BucketBlog", {
      name: bucketName(env, "blog"),
      jurisdiction,
      lifecycleRules: [abortIncompleteUploads("abort-incomplete-uploads", 1)],
      cors: [blogUploadRule(`https://${host(settings.hostnames.site)}`)],
    }).pipe(RemovalPolicy.protect());

    // The backup copy: a private bucket where the server copies the
    // backups, each run under a prefix of its own. The lock keeps every
    // object for backupCopyLockDays, whoever holds a key; the lifecycle
    // then deletes what is older than backupCopyRetentionDays.
    const backupCopy = settings.backupCopy
      ? yield* Cloudflare.R2.Bucket("BucketBackupCopy", {
          name: bucketName(env, "backup-copy"),
          jurisdiction,
          lifecycleRules: [
            abortIncompleteUploads("abort-incomplete-uploads", 1),
            expire("expire-copies", "", backupCopyRetentionDays),
          ],
          locks: [
            {
              id: "lock-every-copy",
              enabled: true,
              prefix: "",
              condition: {
                type: "Age",
                maxAgeSeconds: backupCopyLockDays * day,
              },
            },
          ],
        }).pipe(RemovalPolicy.protect())
      : undefined;

    const withKey = (bucket: Cloudflare.R2.Bucket, id: string, kind: string) =>
      keyOf(id, bucket, kind).pipe(
        Effect.map((key) => ({ bucket: bucket.bucketName, key }))
      );

    return {
      r2Endpoint: `https://${accountId}.${jurisdiction}.r2.cloudflarestorage.com`,
      media: yield* withKey(media, "KeyMedia", "media"),
      backups: yield* withKey(backups, "KeyBackups", "backups"),
      blog: yield* withKey(blog, "KeyBlog", "blog"),
      backupCopy:
        backupCopy === undefined
          ? undefined
          : yield* withKey(backupCopy, "KeyBackupCopy", "backup-copy"),
    };
  });
