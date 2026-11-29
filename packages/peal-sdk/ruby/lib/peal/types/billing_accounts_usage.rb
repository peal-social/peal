# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The connected accounts of a workspace's billing account this calendar month (UTC), which per-account pricing
    # bills: each day counts the most accounts connected at once across the account's workspaces, for days 1 to 30 (the
    # 31st is free), and the month's account-days go through the rate card's ladder.
    class BillingAccountsUsage < Internal::Types::Model
      field :account_days, -> { Integer }, optional: false, nullable: true, api_name: "accountDays"

      field :connected, -> { Integer }, optional: false, nullable: false

      field :estimate, -> { Peal::Types::Money }, optional: false, nullable: true

      field :next_account, -> { Peal::Types::Money }, optional: false, nullable: true, api_name: "nextAccount"

      field :pooled, -> { Integer }, optional: false, nullable: false
    end
  end
end
