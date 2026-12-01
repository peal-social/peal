import * as Alchemy from "alchemy";

/** What the GitHub stack gives: the tap's page. */
export interface GitHubOutputs {
  readonly tapUrl: string;
}

/** The GitHub stack's one stage: the organisation has one of each. */
export const gitHubStage = "peal";

/** The typed handle of the GitHub stack. */
export class GitHubStack extends Alchemy.Stack<
  GitHubStack,
  GitHubOutputs,
  typeof gitHubStage
>()("GitHub") {}
