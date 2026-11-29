# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Whether the workspace makes images, who makes them, and what one costs.
    class AssistantImagesStatus < Internal::Types::Model
      field :aspects, -> { Internal::Types::Array[Peal::Types::ImageAspect] }, optional: false, nullable: false

      field :available, -> { Internal::Types::Boolean }, optional: false, nullable: false

      field :daily_limit, -> { Integer }, optional: false, nullable: false, api_name: "dailyLimit"

      field :max_prompt_length, -> { Integer }, optional: false, nullable: false, api_name: "maxPromptLength"

      field :month, -> { Peal::Types::AssistantMonth }, optional: false, nullable: true

      field :reason, -> { Peal::Types::AssistantOffReason }, optional: false, nullable: true

      field :request_cost, -> { Integer }, optional: false, nullable: false, api_name: "requestCost"

      field :source, -> { Peal::Types::AssistantImageSource }, optional: false, nullable: true
    end
  end
end
