# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What is priced in one currency: the account ladder and each meter.
    class Prices < Internal::Types::Model
      field :accounts, -> { Peal::Types::PricesAccounts }, optional: false, nullable: false

      field :meters, -> { Peal::Types::PricesMeters }, optional: false, nullable: false
    end
  end
end
