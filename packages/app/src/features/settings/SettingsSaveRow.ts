import { pealButton, pealSettingsGroupRow } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

/** Last row of a settings group. It shows up once there is something to save. */
export const settingsSaveRow = <M>(
  h: Html.H<M>,
  options: { readonly dirty: boolean; readonly key: string; readonly onSave: M },
) =>
  options.dirty &&
  pealSettingsGroupRow(h, {
    children: [
      h.div.class("flex justify-end").children(
        pealButton(h, {
          children: ["Save changes"],
          onPress: options.onSave,
          size: "sm",
          variant: "primary",
        }),
      ),
    ],
    key: options.key,
  });
