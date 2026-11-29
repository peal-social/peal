# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What an ad account's ads did each day over a range of its calendar.
    class AdInsightReport < Internal::Types::Model
      field :account, -> { Peal::Types::AdAccount }, optional: false, nullable: false

      field :from, -> { String }, optional: false, nullable: false

      field :rows, -> { Internal::Types::Array[Peal::Types::AdInsightDay] }, optional: false, nullable: false

      field :to, -> { String }, optional: false, nullable: false
    end
  end
end
