/**
 * The build options of an image whose id follows its content: without BuildKit's provenance
 * attestation, which records the build's time, so a cache hit gives the
 * image the id it had. With it, every deploy gave every image a new id,
 * Alchemy updated each, and a shipped one was sent to the server again
 * (2026-12-01). Every image a stage builds goes through it.
 */
export const steadyBuild = (options: ReadonlyArray<string> = []): Array<string> => [...options, "--provenance=false"];
