#!/usr/bin/env bun
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { peal } from "./Peal.ts";
import { version } from "./Version.ts";

/** `peal`, on Bun: the arguments of the process, the result on stdout, a rejection on stderr with exit code 1. */
Command.run(peal, { version }).pipe(Effect.provide(BunServices.layer), BunRuntime.runMain);
