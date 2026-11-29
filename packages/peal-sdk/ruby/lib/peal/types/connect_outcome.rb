# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # How completing a connection ended: the account became a channel (`connected`), or the sign-in reached several
    # accounts (`choose`), among which the member picks before `expiresAt` with `channels.chooseAccounts`.
    class ConnectOutcome < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::ConnectOutcomeConnected }, key: "connected"

      member -> { Peal::Types::ConnectOutcomeChoose }, key: "choose"
    end
  end
end
