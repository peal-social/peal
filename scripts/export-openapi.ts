import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  buildPealOpenApiDocument,
  pealHttpExpose,
} from "../packages/domain/src/index.ts";

const rootDir = path.resolve(import.meta.dirname, "..");
const fernOpenApiDir = path.resolve(rootDir, "fern/openapi");

mkdirSync(fernOpenApiDir, { recursive: true });

const document = buildPealOpenApiDocument();

writeFileSync(
  path.resolve(fernOpenApiDir, "openapi.json"),
  `${JSON.stringify(document, null, 2)}\n`,
  "utf-8"
);

process.stdout.write(
  `Exported fern/openapi/openapi.json (${String(pealHttpExpose.length)} endpoints, under Fern's 200-endpoint free limit).\n`
);
