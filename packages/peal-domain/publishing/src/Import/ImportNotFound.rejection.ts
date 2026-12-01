import * as Domain from "@alchemy.run/domain";
import { ImportId } from "./Import.id.ts";

/** No import of the caller's workspace has this id. */
export class ImportNotFound extends Domain.Rejection(
  "ImportNotFound",
  { importId: ImportId },
  { httpApiStatus: 404, description: "No import has this id." },
) {}
