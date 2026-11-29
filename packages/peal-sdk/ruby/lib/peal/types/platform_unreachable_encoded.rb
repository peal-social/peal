# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The platform did not answer, or failed on its side. Nothing was connected; try again later.
    class PlatformUnreachableEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::PlatformUnreachableEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
