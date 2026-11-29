# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # No workspace with this id is open to the caller. Whether it exists for someone else is not told.
    class WorkspaceNotFoundEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::WorkspaceNotFoundEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
