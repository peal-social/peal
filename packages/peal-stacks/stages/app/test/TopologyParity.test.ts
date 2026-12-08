import { describe, expect, it } from "@effect/vitest";
import { settingsOf } from "peal-server/Docker/Settings";
import { environmentNames, environments } from "peal-stacks-topology";
import { serverStageSettings } from "../src/Settings.ts";

describe("peal-stacks-topology parity with peal-server Docker settings", () => {
  it.each(environmentNames)(
    "keeps %s URLs aligned between topology and server defaults",
    (stage) => {
      const serverDefaults = settingsOf(stage);
      const derived = serverStageSettings(stage);
      expect(derived).toStrictEqual(serverDefaults);
      expect(serverDefaults.publicUrl).toBe(environments[stage].urls.app);
      expect(serverDefaults.shortLinkBase).toBe(environments[stage].urls.shortLinkBase);
      expect(serverDefaults.siteUrl).toBe(environments[stage].urls.site);
      expect(serverDefaults.docsUrl).toBe(environments[stage].urls.docs);
    },
  );
});
