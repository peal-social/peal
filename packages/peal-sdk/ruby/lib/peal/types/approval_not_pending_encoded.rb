# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post does not wait for an approval: none was asked, or it was already decided, withdrawn or scheduled.
    class ApprovalNotPendingEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
