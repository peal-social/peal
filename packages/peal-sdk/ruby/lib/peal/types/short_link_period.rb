# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The UTC days clicks were counted over, both included.
    class ShortLinkPeriod < Internal::Types::Model
      field :from, -> { String }, optional: false, nullable: false

      field :to, -> { String }, optional: false, nullable: false
    end
  end
end
