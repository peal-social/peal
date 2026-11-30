import type { Grants } from "peal-domain-shared/Grants";
import { configureAssistant, useAssistant } from "./Permissions.ts";

/**
 * What each role holds of this model's permissions. They are the
 * assistant's own names, granted the same way there: joining both models'
 * grants keeps each once.
 */
export const grants: Grants = {
  owner: [useAssistant, configureAssistant],
  admin: [useAssistant, configureAssistant],
  editor: [useAssistant],
  contributor: [useAssistant],
};
