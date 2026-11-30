import * as Domain from "@alchemy.run/domain";
import { AccountSetId } from "./AccountSet.id.ts";

/** No account set of the caller's workspace has this id: never saved, removed, or another workspace's. */
export class AccountSetNotFound extends Domain.Rejection(
  "AccountSetNotFound",
  { setId: AccountSetId },
  { httpApiStatus: 404, description: "No account set of the caller's workspace has this id." },
) {}
