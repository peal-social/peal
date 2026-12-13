import * as Stream from "effect/Stream";
import { randomHex } from "./PlatformCrypto.ts";
import type { Upload } from "./PlatformHttp.ts";

// A `multipart/form-data` body written whole, for the uploads an SDK does
// not make (a Telegram album's `attach://` files, a Discord webhook's
// files): text fields, then files, each with its name, file name and
// type. One request's body, held in memory: the platforms that take it
// cap a request well under `PlatformHttp`'s limits.

/** A text field. */
export interface TextPart {
  readonly name: string;
  readonly value: string;
}

/** A file field. */
export interface FilePart {
  readonly name: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

const encoder = new TextEncoder();

// A name or file name inside a quoted header value: no quote, backslash or line break.
const quoted = (value: string) => value.replaceAll(/["\\\r\n]/gu, "_");

/** The body and its content type, the boundary drawn at random. */
export const multipart = (fields: ReadonlyArray<TextPart>, files: ReadonlyArray<FilePart>) => {
  const boundary = `peal-${randomHex(12)}`;
  const chunks: Array<Uint8Array> = [];
  for (const field of fields) {
    chunks.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(field.name)}"\r\n\r\n${field.value}\r\n`,
      ),
    );
  }
  for (const file of files) {
    chunks.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(file.name)}"; filename="${quoted(file.fileName)}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      ),
      file.bytes,
      encoder.encode("\r\n"),
    );
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
};

/** A file field whose bytes are streamed (`MediaFiles.streamOf`). */
export interface StreamedPart<E> {
  readonly name: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly upload: Upload<E>;
}

/** A streamed multipart form: its `Content-Type` header and its streamed body. */
export interface StreamedForm<E> {
  readonly upload: Upload<E>;
  readonly contentType: string;
}

/**
 * A form of text fields then files, streamed: each file's chunks as they
 * are read, between the headers and boundaries written here, its whole
 * length known before it starts (the request's `content-length`). Never
 * a file in one piece: what a platform that takes its files in one form
 * (an object store's POST policy, a chat's album) is sent.
 */
export const streamedForm = <E>(
  fields: ReadonlyArray<TextPart>,
  files: ReadonlyArray<StreamedPart<E>>,
): StreamedForm<E> => {
  const head = multipart(fields, []);
  const boundary = head.contentType.slice(
    head.contentType.indexOf("boundary=") + "boundary=".length,
  );
  // The fields as `multipart` wrote them, less their closing boundary.
  const fieldsPart = head.body.subarray(
    0,
    head.body.byteLength - encoder.encode(`--${boundary}--\r\n`).byteLength,
  );
  let length = fieldsPart.byteLength;
  let chunks: Stream.Stream<Uint8Array, E> = Stream.make(fieldsPart);
  for (const file of files) {
    const fileHead = encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(file.name)}"; filename="${quoted(file.fileName)}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    );
    const end = encoder.encode("\r\n");
    length += fileHead.byteLength + file.upload.length + end.byteLength;
    chunks = chunks.pipe(
      Stream.concat(Stream.make(fileHead)),
      Stream.concat(file.upload.chunks),
      Stream.concat(Stream.make(end)),
    );
  }
  const tail = encoder.encode(`--${boundary}--\r\n`);
  return {
    contentType: head.contentType,
    upload: {
      length: length + tail.byteLength,
      chunks: chunks.pipe(Stream.concat(Stream.make(tail))),
    },
  };
};

/** A form whose one file, after its text fields, is streamed: {@link streamedForm} with one file. */
export const streamedMultipart = <E>(fields: ReadonlyArray<TextPart>, file: StreamedPart<E>) =>
  streamedForm(fields, [file]);
