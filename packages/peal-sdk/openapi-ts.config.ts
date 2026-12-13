import { defineConfig } from "@hey-api/openapi-ts";

// The SDK is generated from the public API's OpenAPI document, which
// peal-contract writes (`nx run peal-contract:generate`). Nothing here
// depends on another package of the workspace: the document is read as a
// file, and the Fetch client is bundled into the output.
export default defineConfig({
  input: "../peal-contract/out/openapi.json",
  output: { module: { extension: ".ts" }, path: "src/generated" },
  plugins: [
    "@hey-api/client-fetch",
    "@hey-api/typescript",
    {
      name: "@hey-api/sdk",
      // One `Peal` class, with a getter per group and a method per
      // operation: `posts.create` is `peal.posts.create(...)`.
      operations: {
        strategy: "single",
        containerName: "Peal",
        methods: "instance",
        nesting: "operationId",
      },
    },
  ],
});
