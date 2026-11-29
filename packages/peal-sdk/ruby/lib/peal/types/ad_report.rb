# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # An ad account's ads over a range of days of its calendar, with what each did.
    class AdReport < Internal::Types::Model
      field :account, -> { Peal::Types::AdAccount }, optional: false, nullable: false

      field :from, -> { String }, optional: false, nullable: false

      field :rows, -> { Internal::Types::Array[Peal::Types::Ad] }, optional: false, nullable: false

      field :to, -> { String }, optional: false, nullable: false
    end
  end
end
