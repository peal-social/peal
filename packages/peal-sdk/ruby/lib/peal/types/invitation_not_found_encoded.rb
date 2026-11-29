# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace has no pending invitation with this id: it was accepted, declined or revoked, or never existed.
    class InvitationNotFoundEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
