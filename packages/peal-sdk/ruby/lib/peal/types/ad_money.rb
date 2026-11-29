# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # An amount of money: a whole number of the currency's minor units, and its currency.
    class AdMoney < Internal::Types::Model
      field :amount, -> { Integer }, optional: false, nullable: false

      field :currency, -> { String }, optional: false, nullable: false
    end
  end
end
