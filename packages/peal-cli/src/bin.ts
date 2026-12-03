#!/usr/bin/env bun
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { peal } from "./Peal.ts";
import { version } from "./Version.ts";

/** `peal`, run by Bun and compiled into the release's executables, on Effect's Node platform as `node.ts` is: the arguments of the process, the result on stdout, a rejection on stderr with exit code 1. */
Command.run(peal, { version }).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
