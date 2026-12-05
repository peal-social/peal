import type { Grants } from "peal-domain-shared/Grants";
import {
  approveAutomations,
  controlAutomations,
  manageAutomations,
  readAutomations,
} from "./Permissions.ts";

/** What each workspace role holds of the automations model's permissions. */
export const grants: Grants = {
  owner: [readAutomations, manageAutomations, controlAutomations, approveAutomations],
  admin: [readAutomations, manageAutomations, controlAutomations, approveAutomations],
  editor: [readAutomations, manageAutomations, approveAutomations],
  contributor: [readAutomations],
  viewer: [readAutomations],
};
