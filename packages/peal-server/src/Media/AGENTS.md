# Media

Bucket access, signing, probing, owner marker and orphan sweep (model rules:
[`packages/peal-domain/media/AGENTS.md`](../../../peal-domain/media/AGENTS.md)).

- Every delete in `S3Bucket.ts` (`remove`, `abort`, each batch of `empty`)
  checks `Ownership.check` first: `<prefix>media/` belongs to one database and
  is never emptied under another marker. Only an operator replaces a marker
  (`bun src/Media/ClaimFolder.ts --yes`).
- Marker replacement uses `If-Match`. Because R2 weakens `GetObject` ETags
  (`W/"…"`) while comparing `If-Match` strongly, `OwnerMarker.ts` strips `W/`
  (`strongTag`, `test/Media/OwnerMarkerS3.test.ts`).
- Sweeps acquire `Ownership.hold`, re-check before each delete, scan only
  `<prefix>media/` keys of Peal's shape, and stop past the circuit breaker
  (>100 files, or >20% of >=50). Keep `PEAL_MEDIA_SWEEPS=off` unless the bucket
  belongs solely to the production database.
- Never trust declared MIME types. Probe magic bytes (`Signature.ts`) then
  library format, refusing unsupported formats (SVG, TIFF, HEIF). Bound every
  reader: per-kind size limit before reading, sliced PDFs, 1-minute timeout per
  file, `ffprobe` killed with its scope and restricted to one demuxer plus the
  signed URL's protocols (`Ffprobe.ts`). Never log or span signed URLs.
- A file missing from the bucket when probed returns `unreadable`, never a
  retried defect.
