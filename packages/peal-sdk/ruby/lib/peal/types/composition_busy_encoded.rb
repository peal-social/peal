# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace already has a slide video queued or being composed (`slideshowId`): one is composed at a time.
    # Nothing was asked or counted; ask again once it has ended.
    class CompositionBusyEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :slideshow_id, -> { String }, optional: false, nullable: false, api_name: "slideshowId"
    end
  end
end
