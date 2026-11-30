import * as Domain from "@alchemy.run/domain";
import { Ending } from "./Brief.ts";

/** A generation ended: the file it made, or why it failed. */
export class GenerationEnded extends Domain.Event("GenerationEnded", { ending: Ending }) {}
