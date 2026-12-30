/**
 * Better Auth can only read a visitor's address from a header. Peal's HTTP layer works out the
 * address (`ClientAddress.ts`) and passes it on in this one, over whatever the visitor sent in it.
 */
export const CLIENT_ADDRESS_HEADER = "x-peal-client-address";
