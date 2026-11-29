# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's partner account still owns `owned` workspaces: delete each through the partner API first. Nothing
    # was deleted.
    class PartnerOwnsWorkspacesEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::PartnerOwnsWorkspacesEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :owned, -> { Integer }, optional: false, nullable: false
    end
  end
end
