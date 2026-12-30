import { Decrypter, Encrypter } from "age-encryption";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { redactTelemetryText } from "../telemetry/Observability.ts";

/** Scrypt work factor for random 32+ character machine-generated backup keys. */
export const BACKUP_SCRYPT_WORK_FACTOR = 15;

export class BackupCryptoError extends Schema.TaggedError<
  BackupCryptoError,
  { readonly brand: unique symbol }
>()("BackupCryptoError", {
  reason: Schema.String,
}) {}

export interface EncryptedFileResult {
  readonly bytes: number;
  readonly sha256: string;
}

const makeCryptoError = (prefix: string, cause: unknown): BackupCryptoError => {
  const detail = cause instanceof Error ? cause.message : String(cause);

  return new BackupCryptoError({
    reason: redactTelemetryText(`${prefix}: ${detail}`),
  });
};

/** `age-encryption` reports a wrong passphrase only in the text of a plain `Error`. */
const AGE_WRONG_KEY_MESSAGE = "no identity matched";

const makeDecryptError = (prefix: string, cause: unknown): BackupCryptoError =>
  cause instanceof Error && cause.message.includes(AGE_WRONG_KEY_MESSAGE)
    ? new BackupCryptoError({
        reason: "PEAL_BACKUP_ENCRYPTION_KEY does not match the key this backup was encrypted with.",
      })
    : makeCryptoError(prefix, cause);

const createEncrypter = (key: Redacted.Redacted<string>): Encrypter => {
  const encrypter = new Encrypter();
  encrypter.setPassphrase(Redacted.value(key));
  encrypter.setScryptWorkFactor(BACKUP_SCRYPT_WORK_FACTOR);

  return encrypter;
};

const createDecrypter = (key: Redacted.Redacted<string>): Decrypter => {
  const decrypter = new Decrypter();
  decrypter.addPassphrase(Redacted.value(key));

  return decrypter;
};

export const encryptBytes = (
  plaintext: Uint8Array,
  key: Redacted.Redacted<string>,
): Effect.Effect<Uint8Array, BackupCryptoError> =>
  Effect.tryPromise({
    catch: (cause) => makeCryptoError("Failed to encrypt bytes with age", cause),
    try: () => createEncrypter(key).encrypt(plaintext),
  });

export const decryptBytes = (
  ciphertext: Uint8Array,
  key: Redacted.Redacted<string>,
): Effect.Effect<Uint8Array, BackupCryptoError> =>
  Effect.tryPromise({
    catch: (cause) => makeDecryptError("Failed to decrypt bytes with age", cause),
    try: () => createDecrypter(key).decrypt(ciphertext),
  });

export const sha256File = (
  filePath: string,
): Effect.Effect<EncryptedFileResult, BackupCryptoError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const hasher = new Bun.CryptoHasher("sha256");
    let bytes = 0;

    yield* fs.stream(filePath).pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          hasher.update(chunk);
          bytes += chunk.byteLength;
        }),
      ),
      Effect.mapError((cause) => makeCryptoError("Failed to hash file", cause)),
    );

    const sha256 = hasher.digest("hex");

    return { bytes, sha256 };
  });

const writeReadableStreamToFile = (
  stream: ReadableStream<Uint8Array>,
  outputPath: string,
  computeHash: boolean,
): Effect.Effect<EncryptedFileResult, BackupCryptoError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const hasher = computeHash ? new Bun.CryptoHasher("sha256") : null;
    let bytes = 0;

    const tracked = Stream.fromReadableStream({
      evaluate: () => stream,
      onError: (cause) => makeCryptoError("Age stream failed", cause),
    }).pipe(
      Stream.mapEffect((chunk) =>
        Effect.sync(() => {
          if (hasher !== null) {
            hasher.update(chunk);
          }

          bytes += chunk.byteLength;

          return chunk;
        }),
      ),
    );

    yield* Stream.run(tracked, fs.sink(outputPath)).pipe(
      Effect.mapError((cause) =>
        Schema.is(BackupCryptoError)(cause)
          ? cause
          : makeCryptoError("Failed to write stream to file", cause),
      ),
    );

    const sha256 = hasher !== null ? hasher.digest("hex") : "";

    return { bytes, sha256 };
  });

/**
 * Streams plaintext chunks directly into an `age` passphrase encrypter and writes the
 * authenticated ciphertext to `outputPath` while computing the ciphertext SHA-256.
 * Plaintext never touches disk.
 */
export const encryptStreamToFile = <E, R>(
  plaintext: Stream.Stream<Uint8Array, E, R>,
  outputPath: string,
  key: Redacted.Redacted<string>,
): Effect.Effect<EncryptedFileResult, BackupCryptoError, R | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const partialPath = `${outputPath}.part`;
    const webInput = yield* Stream.toReadableStreamEffect(plaintext);

    const encryptedStream = yield* Effect.tryPromise({
      catch: (cause) => makeCryptoError("Failed to initialize age encryption stream", cause),
      try: () => createEncrypter(key).encrypt(webInput),
    });

    const result = yield* writeReadableStreamToFile(encryptedStream, partialPath, true).pipe(
      Effect.tapError(() => fs.remove(partialPath, { force: true }).pipe(Effect.ignore)),
    );

    yield* fs.rename(partialPath, outputPath).pipe(
      Effect.mapError((cause) => makeCryptoError("Failed to finalize encrypted file", cause)),
      Effect.tapError(() => fs.remove(partialPath, { force: true }).pipe(Effect.ignore)),
    );

    return result;
  });

/**
 * Verifies the encrypted file's SHA-256 (when provided), decrypts the entire `age` stream
 * to a staging file, and only atomically moves the plaintext to `outputPath` once every
 * ChaCha20-Poly1305 chunk and the final stream authentication tag succeed.
 */
export const decryptFileVerified = (input: {
  readonly expectedSha256?: string;
  readonly inputPath: string;
  readonly key: Redacted.Redacted<string>;
  readonly outputPath: string;
}): Effect.Effect<{ readonly bytes: number }, BackupCryptoError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    if (input.expectedSha256 !== undefined) {
      const actual = yield* sha256File(input.inputPath);

      if (actual.sha256 !== input.expectedSha256) {
        return yield* new BackupCryptoError({
          reason: `Encrypted backup SHA-256 mismatch: expected ${input.expectedSha256}, got ${actual.sha256}.`,
        });
      }
    }

    const partialPath = `${input.outputPath}.part`;
    const ciphertextWebStream = yield* Stream.toReadableStreamEffect(fs.stream(input.inputPath));

    const decryptedStream = yield* Effect.tryPromise({
      catch: (cause) => makeDecryptError("Failed to decrypt age header", cause),
      try: () => createDecrypter(input.key).decrypt(ciphertextWebStream),
    });

    const written = yield* writeReadableStreamToFile(decryptedStream, partialPath, false).pipe(
      Effect.tapError(() => fs.remove(partialPath, { force: true }).pipe(Effect.ignore)),
    );

    yield* fs.rename(partialPath, input.outputPath).pipe(
      Effect.mapError((cause) => makeCryptoError("Failed to finalize decrypted file", cause)),
      Effect.tapError(() => fs.remove(partialPath, { force: true }).pipe(Effect.ignore)),
    );

    return { bytes: written.bytes };
  });
