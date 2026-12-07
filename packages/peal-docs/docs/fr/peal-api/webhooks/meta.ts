import { defineMeta } from "blume";

import { shared } from "../../../peal-api/webhooks/meta.$.ts";

export default defineMeta({
  ...shared,
  title: "Webhooks",
});
