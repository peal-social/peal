import manifest from "../package.json" with { type: "json" };

/** What `peal --version` prints: the version this build was released as (`peal-cli-v<version>`). */
export const version: string = manifest.version;
