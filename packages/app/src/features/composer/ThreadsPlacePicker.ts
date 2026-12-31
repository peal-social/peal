import { cx, pealButton } from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import type { ThreadsPlace } from "../../api/PealBackendClient.ts";
import type { ComposerThreadsOptions } from "../../state/WorkspaceData.ts";

export interface ThreadsPlacePickerOptions<M> {
  readonly chosen: ComposerThreadsOptions | undefined;
  readonly error: string | null;
  readonly onChoose: (options: ComposerThreadsOptions) => M;
  readonly onQuery: (value: string) => M;
  readonly onSearch: M;
  readonly places: readonly ThreadsPlace[];
  readonly query: string;
  readonly status: "idle" | "loading" | "loaded" | "error";
}

const chosenPlace = <M>(h: Html.H<M>, name: string, onRemove: M) =>
  h.div
    .key("threads-place-chosen")
    .class("space-y-2")
    .children(
      h.span.class("block txt-compact-small-plus text-ui-fg-base").children("Place on Threads"),
      h.div
        .class(
          "flex items-center justify-between gap-3 rounded-lg border border-ui-border-base bg-ui-bg-base px-3 py-2",
        )
        .children(
          h.span.class("min-w-0 truncate txt-compact-small text-ui-fg-base").children(name),
          pealButton(h, {
            children: ["Remove place"],
            onPress: onRemove,
            size: "sm",
            variant: "secondary",
          }),
        ),
    );

const resultList = <M>(h: Html.H<M>, options: ThreadsPlacePickerOptions<M>) =>
  h.ul
    .attr("aria-label", "Places found")
    .class(
      "divide-y divide-ui-border-base overflow-hidden rounded-lg border border-ui-border-base bg-ui-bg-base",
    )
    .children(
      options.places.map(({ address, id, name }) =>
        h.li
          .key(id)
          .class(
            "flex items-center justify-between gap-3 px-3 py-2 txt-compact-small text-ui-fg-base transition-fg hover:bg-ui-bg-base-hover",
          )
          .children(
            h.span
              .class("min-w-0")
              .children(
                h.span.class("block truncate txt-compact-small text-ui-fg-base").children(name),
                address.length > 0 &&
                  h.span
                    .class("block truncate txt-compact-xsmall text-ui-fg-subtle")
                    .children(address),
              ),
            pealButton(h, {
              ariaLabel: `Add ${name}`,
              children: ["Add"],
              onPress: options.onChoose({ locationId: id, locationName: name }),
              size: "sm",
              variant: "secondary",
            }),
          ),
      ),
    );

/** Finds a place by name and tags the post with it. A search runs only when asked: Threads counts them. */
export const threadsPlacePicker = <M>(h: Html.H<M>, options: ThreadsPlacePickerOptions<M>) => {
  const locationId = options.chosen?.locationId;
  if (locationId !== undefined) {
    return chosenPlace(
      h,
      options.chosen?.locationName ?? `Place ${locationId}`,
      options.onChoose({}),
    );
  }

  const searching = options.status === "loading";
  const hasError = options.error !== null && options.error.trim().length > 0;
  const errorId = "composer-threads-place-error";

  return h.form
    .key("threads-place-search")
    .class("space-y-2")
    .on("submit", options.onSearch, { preventDefault: true })
    .children(
      h.div.class("space-y-1.5").children(
        h.label
          .attr("for", "composer-threads-place")
          .class("block txt-compact-small-plus text-ui-fg-base")
          .children("Place on Threads"),
        h.div.class("flex items-center gap-2").children(
          h.input
            .attrs({
              "aria-describedby": hasError ? errorId : undefined,
              "aria-invalid": hasError ? "true" : undefined,
              "data-slot": "input",
              id: "composer-threads-place",
              name: "composer-threads-place",
              placeholder: "Search for a place",
              type: "search",
            })
            .class(
              cx(
                "block h-8 w-full min-w-0 flex-1 rounded-md bg-ui-bg-field px-2.5 txt-compact-small text-ui-fg-base placeholder:text-ui-fg-muted transition-fg hover:bg-ui-bg-field-hover outline-hidden",
                hasError
                  ? "shadow-borders-error"
                  : "shadow-borders-base focus-visible:shadow-borders-interactive-with-active",
              ),
            )
            .value(options.query)
            .on("input", ({ value }) => options.onQuery(value)),
          pealButton(h, {
            children: [searching ? "Searching…" : "Search"],
            disabled: searching || options.query.trim().length === 0,
            onPress: options.onSearch,
            variant: "secondary",
          }),
        ),
        hasError &&
          h.p
            .attrs({ id: errorId, role: "alert" })
            .class("txt-compact-xsmall text-ui-fg-error")
            .children(options.error),
      ),
      options.status === "loaded" &&
        Array.isReadonlyArrayEmpty(options.places) &&
        h.p
          .attr("role", "status")
          .class("txt-compact-xsmall text-ui-fg-subtle")
          .children("No place found. Try another name."),
      Array.isReadonlyArrayNonEmpty(options.places) && resultList(h, options),
    );
};
