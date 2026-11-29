import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as Layer from "effect/Layer";
import { servePeal } from "./Http.ts";
import { pealInMemory } from "./PealLive.ts";
import { Ports } from "./Ports.ts";

/**
 * `bun run dev`: both models in memory and every route on one port
 * (`PORT`, 8787 by default), in one Bun process, no Docker. State lives as
 * long as the process.
 */
const port = Number(process.env["PORT"] ?? 8787);

servePeal(pealInMemory()).pipe(
  Layer.provide(Ports(`http://localhost:${port}/l/`)),
  Layer.provide(BunHttpServer.layer({ port })),
  Layer.launch,
  BunRuntime.runMain,
);

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };
