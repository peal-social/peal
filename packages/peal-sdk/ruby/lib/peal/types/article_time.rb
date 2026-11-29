# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # When an article goes out: at `at`, or now when it is left out, with the time zone it is scheduled in.
    class ArticleTime < Internal::Types::Model
      field :at, -> { String }, optional: true, nullable: false

      field :time_zone, -> { String }, optional: false, nullable: false, api_name: "timeZone"
    end
  end
end
