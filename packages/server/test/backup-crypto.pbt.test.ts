import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { BunFileSystem } from "@effect/platform-bun";
import { describe, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import {
  decryptBytes,
  decryptFileVerified,
  encryptBytes,
  encryptStreamToFile,
} from "../src/backup/BackupCrypto.ts";

const TEST_KEY = Redacted.make("synthetic-pbt-backup-key-0123456789abcdef0123456789");
const WRONG_KEY = Redacted.make("synthetic-pbt-wrong-key-fedcba9876543210fedcba987654");

const payloadBytesGen = gen
  .array(gen.int({ max: 255, min: 0 }), { maxLength: 4096, minLength: 0 })
  .map((bytes) => new Uint8Array(bytes));

describe("BackupCrypto age encryption properties (T2)", () => {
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
        const ciphertext = await Effect.runPromise(encryptBytes(payload, TEST_KEY));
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
            encryptStreamToFile(Stream.fromIterable(chunks), encryptedPath, TEST_KEY).pipe(
              Effect.provide(BunFileSystem.layer),
            ),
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
