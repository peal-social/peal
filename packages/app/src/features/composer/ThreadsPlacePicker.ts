import { PealButton, PealInput } from "@peal/ui/app";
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
      h.span
        .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
        .children("Place on Threads"),
      h.div
        .class(
          "flex items-center justify-between gap-3 rounded-xl bg-gray-50 px-3.5 py-2 dark:bg-obsidian-800/60",
        )
        .children(
          h.span.class("min-w-0 truncate text-sm text-foreground").children(name),
          PealButton(h, {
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
    .class("divide-y divide-gray-100 dark:divide-obsidian-800")
    .children(
      options.places.map(({ address, id, name }) =>
        h.li
          .key(id)
          .class("flex items-center justify-between gap-3 py-2")
          .children(
            h.span
              .class("min-w-0")
              .children(
                h.span.class("block truncate text-sm text-foreground").children(name),
                address.length > 0 &&
                  h.span.class("block truncate text-xs text-muted-foreground").children(address),
              ),
            PealButton(h, {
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
export const ThreadsPlacePicker = <M>(h: Html.H<M>, options: ThreadsPlacePickerOptions<M>) => {
  const locationId = options.chosen?.locationId;
  if (locationId !== undefined) {
    return chosenPlace(
      h,
      options.chosen?.locationName ?? `Place ${locationId}`,
      options.onChoose({}),
    );
  }

  const searching = options.status === "loading";

  return h.form
    .key("threads-place-search")
    .class("space-y-2")
    .on("submit", options.onSearch, { preventDefault: true })
    .children(
      h.div.class("flex items-end gap-2").children(
        PealInput(h, {
          className: "flex-1",
          error: options.error,
          id: "composer-threads-place",
          label: "Place on Threads",
          onInput: options.onQuery,
          placeholder: "Search for a place",
          type: "search",
          value: options.query,
        }),
        PealButton(h, {
          children: [searching ? "Searching…" : "Search"],
          disabled: searching || options.query.trim().length === 0,
          onPress: options.onSearch,
          variant: "secondary",
        }),
      ),
      options.status === "loaded" &&
        options.places.length === 0 &&
        h.p
          .attr("role", "status")
          .class("text-xs text-muted-foreground")
          .children("No place found. Try another name."),
      options.places.length > 0 && resultList(h, options),
    );
};
