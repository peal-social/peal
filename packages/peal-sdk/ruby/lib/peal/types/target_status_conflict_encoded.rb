# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post's status on that channel does not allow this: only a failed or unconfirmed post is posted again, and only
    # an unconfirmed one is confirmed. `status` is the status it has.
    class TargetStatusConflictEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :status, -> { Peal::Types::PostTargetStatus }, optional: false, nullable: false
    end
  end
end
