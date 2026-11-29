# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # One day of a dashboard: what the range's posts gained (a count can go down), the followers of the channels Peal
    # had read by then, added up, and the views and reach the platforms counted for the accounts that day (a UTC day),
    # null where none tells them.
    class DashboardDay < Internal::Types::Model
      field :date, -> { String }, optional: false, nullable: false

      field :followers, -> { Integer }, optional: false, nullable: true

      field :likes, -> { Integer }, optional: false, nullable: false

      field :quotes, -> { Integer }, optional: false, nullable: false

      field :reach, -> { Integer }, optional: false, nullable: true

      field :replies, -> { Integer }, optional: false, nullable: false

      field :reposts, -> { Integer }, optional: false, nullable: false

      field :views, -> { Integer }, optional: false, nullable: true
    end
  end
end
