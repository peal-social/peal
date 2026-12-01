import path from "node:path";

/** Where the run writes its Mailpit's address, for the journeys to read. */
export const mailpitUrlFile = path.join(
  import.meta.dirname,
  "..",
  ".e2e",
  "mailpit-url"
);

/**
 * Where the run writes its server's own address: the test routes
 * (`/test/…`) answer there, as the web app forwards only `/api`.
 */
export const serverUrlFile = path.join(
  import.meta.dirname,
  "..",
  ".e2e",
  "server-url"
);
