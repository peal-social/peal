# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no channel set with this id, or of this name where a request names one.
    class ChannelSetNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
