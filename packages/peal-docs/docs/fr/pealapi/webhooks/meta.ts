import { defineMeta } from "blume";

import { shared } from "../../../pealapi/webhooks/meta.$.ts";

export default defineMeta({
  ...shared,
  title: "Webhooks",
});
