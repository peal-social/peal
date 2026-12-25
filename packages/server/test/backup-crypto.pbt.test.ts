import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { BunFileSystem } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import {
  BACKUP_SCRYPT_WORK_FACTOR,
  decryptBytes,
  decryptFileVerified,
  encryptBytes,
  encryptStreamToFile,
} from "../src/backup/BackupCrypto.ts";

const TEST_KEY = Redacted.make("synthetic-pbt-backup-key-0123456789abcdef0123456789");
const WRONG_KEY = Redacted.make("synthetic-pbt-wrong-key-fedcba9876543210fedcba987654");
// Lower scrypt work factor keeps PBT loops fast; the default production work factor (15) is tested explicitly below.
const PBT_CRYPTO_OPTIONS = { scryptWorkFactor: 10 } as const;

const payloadBytesGen = gen
  .array(gen.int({ max: 255, min: 0 }), { maxLength: 4096, minLength: 0 })
  .map((bytes) => new Uint8Array(bytes));

describe("BackupCrypto age encryption properties (T2)", () => {
  it("encrypts with the default production scrypt work factor for both bytes and streams", async () => {
    expect(BACKUP_SCRYPT_WORK_FACTOR).toBe(15);

    const payload = new TextEncoder().encode("synthetic-default-work-factor-payload");
    const ciphertext = await Effect.runPromise(encryptBytes(payload, TEST_KEY));
    const header = new TextDecoder().decode(ciphertext.subarray(0, 128));
    expect(header).toMatch(/^age-encryption\.org\/v1\n-> scrypt \S+ 15\n/u);
    expect(await Effect.runPromise(decryptBytes(ciphertext, TEST_KEY))).toEqual(payload);

    const dir = mkdtempSync(path.join(tmpdir(), "peal-backup-crypto-default-"));

    try {
      const encryptedPath = path.join(dir, "default.age");
      const decryptedPath = path.join(dir, "default.plain");
      const meta = await Effect.runPromise(
        encryptStreamToFile(Stream.make(payload), encryptedPath, TEST_KEY).pipe(
          Effect.provide(BunFileSystem.layer),
        ),
      );
      const streamHeader = new TextDecoder().decode(
        new Uint8Array(await Bun.file(encryptedPath).slice(0, 128).arrayBuffer()),
      );
      expect(streamHeader).toMatch(/^age-encryption\.org\/v1\n-> scrypt \S+ 15\n/u);
      await Effect.runPromise(
        decryptFileVerified({
          expectedSha256: meta.sha256,
          inputPath: encryptedPath,
          key: TEST_KEY,
          outputPath: decryptedPath,
        }).pipe(Effect.provide(BunFileSystem.layer)),
      );
      expect(new Uint8Array(await Bun.file(decryptedPath).arrayBuffer())).toEqual(payload);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  propTest(
    "round-trips arbitrary bytes via encryptBytes/decryptBytes and rejects wrong key, bit flip, and truncation",
    { maxRuns: 16, timeout: 30_000 },
    property(
      gen.record({
        flipIndexSeed: gen.int({ max: 100_000, min: 0 }),
        flipMask: gen.int({ max: 255, min: 1 }),
        payload: payloadBytesGen,
        truncateBytes: gen.int({ max: 64, min: 1 }),
      }),
      async ({ flipIndexSeed, flipMask, payload, truncateBytes }) => {
        const ciphertext = await Effect.runPromise(
          encryptBytes(payload, TEST_KEY, PBT_CRYPTO_OPTIONS),
        );
        expect(ciphertext.byteLength).toBeGreaterThan(payload.byteLength);

        const decrypted = await Effect.runPromise(decryptBytes(ciphertext, TEST_KEY));
        expect(decrypted).toEqual(payload);

        // Wrong key must be rejected
        const wrongKeyExit = await Effect.runPromiseExit(decryptBytes(ciphertext, WRONG_KEY));
        expect(Exit.isFailure(wrongKeyExit)).toBe(true);

        // Flipping any byte in ciphertext must be rejected
        const tampered = new Uint8Array(ciphertext);
        const flipIndex = flipIndexSeed % tampered.byteLength;
        tampered[flipIndex] = (tampered[flipIndex] ?? 0) ^ flipMask;
        const tamperedExit = await Effect.runPromiseExit(decryptBytes(tampered, TEST_KEY));
        expect(Exit.isFailure(tamperedExit)).toBe(true);

        // Truncating any non-zero number of bytes must be rejected
        const cut = Math.min(truncateBytes, ciphertext.byteLength);
        const truncated = ciphertext.subarray(0, ciphertext.byteLength - cut);
        const truncatedExit = await Effect.runPromiseExit(decryptBytes(truncated, TEST_KEY));
        expect(Exit.isFailure(truncatedExit)).toBe(true);
      },
    ),
  );

  propTest(
    "streams arbitrary chunked payloads to encrypted files and verifies SHA-256 before decrypting",
    { maxRuns: 10, timeout: 30_000 },
    property(
      gen.record({
        chunkSize: gen.int({ max: 512, min: 1 }),
        payload: payloadBytesGen,
      }),
      async ({ chunkSize, payload }) => {
        const dir = mkdtempSync(path.join(tmpdir(), "peal-backup-crypto-pbt-"));

        try {
          const encryptedPath = path.join(dir, "part.age");
          const decryptedPath = path.join(dir, "part.plain");

          const chunks: Uint8Array[] = [];
          for (let offset = 0; offset < payload.byteLength; offset += chunkSize) {
            chunks.push(payload.subarray(offset, offset + chunkSize));
          }

          const encryptedMeta = await Effect.runPromise(
            encryptStreamToFile(
              Stream.fromIterable(chunks),
              encryptedPath,
              TEST_KEY,
              PBT_CRYPTO_OPTIONS,
            ).pipe(Effect.provide(BunFileSystem.layer)),
          );

          expect(encryptedMeta.bytes).toBeGreaterThan(payload.byteLength);
          expect(encryptedMeta.sha256).toMatch(/^[a-f0-9]{64}$/u);

          const decryptedMeta = await Effect.runPromise(
            decryptFileVerified({
              expectedSha256: encryptedMeta.sha256,
              inputPath: encryptedPath,
              key: TEST_KEY,
              outputPath: decryptedPath,
            }).pipe(Effect.provide(BunFileSystem.layer)),
          );
          expect(decryptedMeta.bytes).toBe(payload.byteLength);

          const restoredBytes = new Uint8Array(await Bun.file(decryptedPath).arrayBuffer());
          expect(restoredBytes).toEqual(payload);

          // Hash mismatch must fail before decrypting
          const badHashExit = await Effect.runPromiseExit(
            decryptFileVerified({
              expectedSha256: "0".repeat(64),
              inputPath: encryptedPath,
              key: TEST_KEY,
              outputPath: path.join(dir, "never.plain"),
            }).pipe(Effect.provide(BunFileSystem.layer)),
          );
          expect(Exit.isFailure(badHashExit)).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      },
    ),
  );
});
