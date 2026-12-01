import * as Domain from "@alchemy.run/domain";
import { Email } from "./Invitation.id.ts";

/**
 * The address an invitation went to, sealed under the invitation's own key
 * (`inviteeSubject`): the model carries it and opens it only to email the
 * invitation and to show it to the workspace's managers while it waits.
 * Its key is shredded once the invitation ends (accepted, cancelled,
 * replaced or expired), so the address opens nowhere again, backups of the
 * events included. Rules compare its {@link AddressDigest}, never the
 * address.
 */
export const Invitee = Domain.Sealed(Email);

/** The key an invitation's address is sealed under: the invitation's alone. */
export const inviteeSubject = (invitationId: string): string => `invitation.${invitationId}`;
