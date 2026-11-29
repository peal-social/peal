# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Whether the workspace transcribes its audio and videos, with the provider it chose and its own key, and how many
    # it may still ask for today.
    class AssistantTranscriptionsStatus < Internal::Types::Model
      field :available, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :daily_limit, -> { Integer }, optional: false, nullable: false, api_name: "dailyLimit"

      field :max_bytes, -> { Integer }, optional: false, nullable: false, api_name: "maxBytes"

      field :provider, -> { Peal::Types::AiProvider }, optional: false, nullable: true

      field :remaining, -> { Integer }, optional: false, nullable: false
    end
  end
end
