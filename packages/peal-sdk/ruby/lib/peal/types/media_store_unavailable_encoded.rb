# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The server cannot reach its media store right now. Try again later.
    class MediaStoreUnavailableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::MediaStoreUnavailableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
