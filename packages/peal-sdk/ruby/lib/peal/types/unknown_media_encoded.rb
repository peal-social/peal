# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Some media attached are not the workspace's, or not ready to show: `mediaIds` lists them.
    class UnknownMediaEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :media_ids, -> { Internal::Types::Array[String] }, optional: false, nullable: false, api_name: "mediaIds"
    end
  end
end
