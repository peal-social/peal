# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The range before, of the same length, which the trend compares with.
    class AnalyticsDashboardPrevious < Internal::Types::Model
      field :from, -> { String }, optional: false, nullable: false

      field :to, -> { String }, optional: false, nullable: false
    end
  end
end
