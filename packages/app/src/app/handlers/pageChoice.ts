import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Command, Subscription } from "effect/ui";
import { fetchPageChoiceRemote } from "../../api/PealBackendClient.ts";
import { ConnectPageCommand, OpenAddressCommand } from "../AppCommands.ts";
import type { AppModel, AppMsg, AppUpdate } from "./shared.ts";
import { AppMessage, isLiveMutating, PageChoiceState } from "./shared.ts";

/** Loads the choice from the sign-in this browser just came back from. It needs no Peal account. */
export const pageChoiceSubscription = (model: AppModel) =>
  isLiveMutating(model) &&
  model.route._tag === "ChoosePage" &&
  Subscription.make("pageChoice", "current", () =>
    Stream.fromEffect(
      Effect.promise(() => fetchPageChoiceRemote()).pipe(
        Effect.map((result) =>
          AppMessage.PageChoiceLoaded({
            choice: result.ok ? result.data : null,
            error: result.ok ? null : result.error,
          }),
        ),
      ),
    ),
  );

export const pageChoiceHandlers = {
  CancelledPageChoice: ($: AppUpdate<"CancelledPageChoice">) => {
    const state = $.model.pageChoice;
    if (state._tag !== "ChoosingPage" || state.connectingId !== null) {
      return $.model;
    }

    return $.set($.model).run(
      OpenAddressCommand.make({ url: state.choice.cancelUrl }).pipe(Command.asNoop),
    );
  },

  ChosePage: ($: AppUpdate<"ChosePage">, { externalAccountId }: AppMsg<"ChosePage">) => {
    const state = $.model.pageChoice;
    if (state._tag !== "ChoosingPage" || state.connectingId !== null) {
      return $.model;
    }

    return $.evolve({
      pageChoice: PageChoiceState.ChoosingPage({
        ...state,
        connectingId: externalAccountId,
        error: null,
      }),
    }).run(
      ConnectPageCommand.make({ externalAccountId }).pipe(
        Command.map((error) => AppMessage.PageConnectCompleted({ error })),
      ),
    );
  },

  PageChoiceLoaded: (
    $: AppUpdate<"PageChoiceLoaded">,
    { choice, error }: AppMsg<"PageChoiceLoaded">,
  ) =>
    $.evolve({
      pageChoice:
        choice === null
          ? PageChoiceState.PagesUnavailable({ error: error ?? "Connect the account again." })
          : PageChoiceState.ChoosingPage({ choice, connectingId: null, error: null }),
    }),

  PageConnectCompleted: (
    $: AppUpdate<"PageConnectCompleted">,
    { error }: AppMsg<"PageConnectCompleted">,
  ) => {
    const state = $.model.pageChoice;

    // Without an error the browser is already on its way back, so the buttons stay off.
    return state._tag === "ChoosingPage" && error !== null
      ? $.evolve({
          pageChoice: PageChoiceState.ChoosingPage({ ...state, connectingId: null, error }),
        })
      : $.model;
  },
};
