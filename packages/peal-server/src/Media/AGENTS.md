# Media

Media's bucket, signer, probe, owner marker and orphan sweep. The model's
own rules are in [`packages/peal-domain/media/AGENTS.md`](../../../peal-domain/media/AGENTS.md).

- Every delete in the bucket's folder (`S3Bucket.ts`: `remove`, `abort`,
  each batch of `empty`) checks the owner marker first (`Ownership.check`):
  the folder `<prefix>media/` belongs to one database, and a folder whose
  marker names another is never emptied. Only an operator replaces a
  marker (`bun src/Media/ClaimFolder.ts --yes`).
- The marker is replaced only over the version read (`If-Match`). R2
  answers a `GetObject` with the ETag weakened (`W/"…"`) by Cloudflare's
  edge and compares `If-Match` strongly, so `OwnerMarker.ts` drops the
  `W/` of the tag it read with the body (`strongTag`,
  `test/Media/OwnerMarkerS3.test.ts`).
- A sweep run takes the folder (`Ownership.hold`: the epoch in the
  database, then the marker) and checks it is still held before each
  delete. It reads only `<prefix>media/` and keys of Peal's own shape, and
  stops past its breaker (more than 100 files, or a fifth of 50 or more).
  `PEAL_MEDIA_SWEEPS` stays `off` but where the bucket is the production
  database's own.
- No declared type is trusted. The probe reads the first bytes
  (`Signature.ts`), then the library's own format, and refuses what it
  does not read (SVG, TIFF, HEIF). Every reader is bounded: a size limit per
  kind checked before reading, PDFs read in slices, one minute per file,
  ffprobe killed with its scope.
- ffprobe gets one demuxer and the signed address's protocols only
  (`Ffprobe.ts`). A signed address never reaches a log or a span.
- A file missing from the bucket when probed reads `unreadable`, never a
  defect retried for ever.
