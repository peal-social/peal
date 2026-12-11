import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { renderEffectIsland, renderEffectView } from "../src/effect/astro.ts";

const CounterMsg = UiSchema.TaggedEnum({
  Inc: {},
});

const SampleIsland = Html.component({
  message: CounterMsg,
  model: Schema.Struct({ count: Schema.Finite, note: Schema.String }),
  name: "SampleAstroIsland",
  props: Schema.Struct({ initial: Schema.Finite, note: Schema.String }),
}).make({
  init: ({ props }) => ({ count: props.initial, note: props.note }),
  update: {
    Inc: ($) => $.evolve({ count: (n) => n + 1 }),
  },
  view: (h, model) =>
    h.div.children(
      h.p.children(model.note),
      h.button.on("click", CounterMsg.Inc()).children(String(model.count)),
    ),
});

describe("peal-ui Astro Effect UI bridge (renderEffectView, renderEffectIsland)", () => {
  it("escapes user-controlled text in renderEffectView so HTML cannot inject tags", async () => {
    const html = await renderEffectView((h) =>
      h.p.children('<img src=x onerror="alert(1)"> & "quoted"'),
    );

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("&amp;");
  });

  it("serializes props & initial state safely against </script> breakout in renderEffectIsland", async () => {
    const hostile = '</script><script>alert("xss")</script><!--\u2028\u2029';
    const rendered = await renderEffectIsland(
      "sample-island",
      SampleIsland,
      { initial: 4, note: hostile },
      "load",
    );

    expect(rendered.island).toBe("sample-island");
    expect(rendered.mode).toBe("load");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.stateJson).not.toContain("</script>");
    expect(rendered.stateJson).not.toContain("<!--");

    const parsed: unknown = JSON.parse(rendered.stateJson);
    expect(JSON.stringify(parsed)).toContain("alert");
  });
});
