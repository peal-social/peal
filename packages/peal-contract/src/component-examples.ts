import { adsExamples } from "./ads-examples.ts";
import { automationsExamples } from "./automations-examples.ts";
import { channelsExamples } from "./channels-examples.ts";
import type { ComponentExample } from "./component-example.ts";
import { errorsExamples } from "./errors-examples.ts";
import { inboxExamples } from "./inbox-examples.ts";
import { mediaExamples } from "./media-examples.ts";
import { postsExamples } from "./posts-examples.ts";
import { workspaceExamples } from "./workspace-examples.ts";

// Every example of the OpenAPI document, one file an area of the contract
// (`posts-examples.ts`), whose entries `example` writes.

export const componentExamples: readonly ComponentExample[] = [
  ...adsExamples,
  ...automationsExamples,
  ...channelsExamples,
  ...errorsExamples,
  ...inboxExamples,
  ...mediaExamples,
  ...postsExamples,
  ...workspaceExamples,
];
