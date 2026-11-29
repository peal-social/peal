# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has 100 invitations pending, the most it may: revoke some before inviting anyone else.
    class TooManyInvitationsEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
