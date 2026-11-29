# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Whether a channel posts. `active`: posts go out. `refreshNeeded`: the platform no longer accepts the channel's
    # token, and someone must reconnect the account. `disabled`: the workspace turned the channel off, and nothing goes
    # out on it.
    class ChannelStatus < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::ChannelStatusActive }, key: "active"

      member -> { Peal::Types::ChannelStatusRefreshNeeded }, key: "refreshNeeded"

      member -> { Peal::Types::ChannelStatusDisabled }, key: "disabled"
    end
  end
end
