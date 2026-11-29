# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A poll the post asks its readers with its first part, whose text is the question. It goes where the platform takes
    # one (`poll` in its capabilities: X, Mastodon, Threads); scheduling refuses it anywhere else (`pollNotSupported`),
    # and past each of the platform's bounds. A draft may hold it unfinished.
    class Poll < Internal::Types::Model
      field :choices, -> { Internal::Types::Array[String] }, optional: false, nullable: false

      field :duration_minutes, -> { Integer }, optional: false, nullable: false, api_name: "durationMinutes"

      field :multiple_choice, -> { Internal::Types::Boolean }, optional: true, nullable: false, api_name: "multipleChoice"
    end
  end
end
