/**
 * Whether `address` reads as the address of a post a member found on its
 * platform: an http or https URL.
 */
export const isWebAddress = (address: string | null | undefined): address is string => {
  if (typeof address !== "string" || !URL.canParse(address)) {
    return false;
  }

  const { protocol } = new URL(address);

  return protocol === "https:" || protocol === "http:";
};
