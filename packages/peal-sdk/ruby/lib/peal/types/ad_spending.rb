# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # An ad account with what its boosts made through Peal commit this month, against its monthly ceiling.
    class AdSpending < Internal::Types::Model
      field :account, -> { Peal::Types::AdAccount }, optional: false, nullable: false

      field :committed_this_month, -> { Integer }, optional: false, nullable: false, api_name: "committedThisMonth"
    end
  end
end
