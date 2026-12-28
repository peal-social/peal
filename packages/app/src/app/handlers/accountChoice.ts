import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Command, Subscription } from "effect/ui";
import { fetchAccountChoiceRemote } from "../../api/PealBackendClient.ts";
import { ConnectAccountCommand, OpenAddressCommand } from "../AppCommands.ts";
import type { AppModel, AppMsg, AppUpdate } from "./shared.ts";
import { AppMessage, isLiveMutating, AccountChoiceState } from "./shared.ts";

/** Loads the choice from the sign-in this browser just came back from. It needs no Peal account. */
export const accountChoiceSubscription = (model: AppModel) =>
  isLiveMutating(model) &&
  model.route._tag === "ChooseAccount" &&
  Subscription.make("accountChoice", "current", () =>
    Stream.fromEffect(
      Effect.promise(() => fetchAccountChoiceRemote()).pipe(
        Effect.map((result) =>
          AppMessage.AccountChoiceLoaded({
            choice: result.ok ? result.data : null,
            error: result.ok ? null : result.error,
          }),
        ),
      ),
    ),
  );

export const accountChoiceHandlers = {
  CancelledAccountChoice: ($: AppUpdate<"CancelledAccountChoice">) => {
    const state = $.model.accountChoice;
    if (state._tag !== "ChoosingAccount" || state.connectingId !== null) {
      return $.model;
    }

    return $.set($.model).run(
      OpenAddressCommand.make({ url: state.choice.cancelUrl }).pipe(Command.asNoop),
    );
  },

  ChoseAccount: ($: AppUpdate<"ChoseAccount">, { externalAccountId }: AppMsg<"ChoseAccount">) => {
    const state = $.model.accountChoice;
    if (state._tag !== "ChoosingAccount" || state.connectingId !== null) {
      return $.model;
    }

    return $.evolve({
      accountChoice: AccountChoiceState.ChoosingAccount({
        ...state,
        connectingId: externalAccountId,
        error: null,
      }),
    }).run(
      ConnectAccountCommand.make({ externalAccountId }).pipe(
        Command.map((error) => AppMessage.ChosenAccountConnectCompleted({ error })),
      ),
    );
  },

  AccountChoiceLoaded: (
    $: AppUpdate<"AccountChoiceLoaded">,
    { choice, error }: AppMsg<"AccountChoiceLoaded">,
  ) =>
    $.evolve({
      accountChoice:
        choice === null
          ? AccountChoiceState.AccountsUnavailable({ error: error ?? "Connect the account again." })
          : AccountChoiceState.ChoosingAccount({ choice, connectingId: null, error: null }),
    }),

  ChosenAccountConnectCompleted: (
    $: AppUpdate<"ChosenAccountConnectCompleted">,
    { error }: AppMsg<"ChosenAccountConnectCompleted">,
  ) => {
    const state = $.model.accountChoice;

    // Without an error the browser is already on its way back, so the buttons stay off.
    return state._tag === "ChoosingAccount" && error !== null
      ? $.evolve({
          accountChoice: AccountChoiceState.ChoosingAccount({
            ...state,
            connectingId: null,
            error,
          }),
        })
      : $.model;
  },
};
