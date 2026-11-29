# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The channel cannot do this: its platform does not offer it to the account (`unsupported`), or the account must be
    # connected again to allow it (`reconnect`). Nothing was asked of the platform. A direct message past the time its
    # platform takes an answer is `unsupported` with `reason` `windowClosed` and `closedAt`, when the window shut.
    class InboxActionUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::InboxActionUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :ability, -> { String }, optional: false, nullable: false

      field :closed_at, -> { String }, optional: true, nullable: false, api_name: "closedAt"

      field :reason, -> { Peal::Types::InboxActionUnavailableReason }, optional: true, nullable: false

      field :standing, -> { Peal::Types::InboxActionUnavailableEncodedStanding }, optional: false, nullable: false
    end
  end
end
