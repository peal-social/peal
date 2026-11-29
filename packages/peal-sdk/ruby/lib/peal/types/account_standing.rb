# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What is known of a channel's account beyond its platform's rules. `unrestricted`: the platform asks accounts
    # nothing Peal reads. `read`: the platform answered, with what the account restricts and, when it cannot post now,
    # why. `unread`: the platform could not be asked now; its rules still hold, and the account's are checked when a
    # post is scheduled.
    class AccountStanding < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::AccountStandingUnrestricted }, key: "unrestricted"

      member -> { Peal::Types::AccountStandingRead }, key: "read"

      member -> { Peal::Types::AccountStandingUnread }, key: "unread"
    end
  end
end
