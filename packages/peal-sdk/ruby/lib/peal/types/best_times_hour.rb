# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A weekday and hour in the reading's time zone: how many of the channel's posts went live in it, and the median of
    # what each was given.
    class BestTimesHour < Internal::Types::Model
      field :hour, -> { Integer }, optional: false, nullable: false

      field :median, -> { Peal::Types::BestTimesHourMedian }, optional: false, nullable: true

      field :posts, -> { Integer }, optional: false, nullable: false

      field :weekday, -> { Peal::Types::Weekday }, optional: false, nullable: false
    end
  end
end
