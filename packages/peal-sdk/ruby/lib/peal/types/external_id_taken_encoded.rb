# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Another workspace of the partner has this external id: `workspaceId` is that workspace. Nothing was created or
    # changed.
    class ExternalIDTakenEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::ExternalIDTakenEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :workspace_id, -> { String }, optional: false, nullable: false, api_name: "workspaceId"
    end
  end
end
