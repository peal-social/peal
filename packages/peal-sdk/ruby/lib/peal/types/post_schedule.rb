# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # When a post goes out: the instant, and the IANA time zone it was chosen in.
    class PostSchedule < Internal::Types::Model
      field :at, -> { String }, optional: false, nullable: false

      field :time_zone, -> { String }, optional: false, nullable: false, api_name: "timeZone"
    end
  end
end
