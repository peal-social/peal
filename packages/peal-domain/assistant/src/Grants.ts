import type { Grants } from "peal-domain-shared/Grants";
import { configureAssistant, useAssistant } from "./Permissions.ts";

/** What each role holds of this model's permissions, as the former server's roles held them. */
export const grants: Grants = {
  owner: [useAssistant, configureAssistant],
  admin: [useAssistant, configureAssistant],
  editor: [useAssistant],
  contributor: [useAssistant],
};
