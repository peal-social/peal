# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post waits for an approval, but not the one this decision names: it was asked again, or says something else
    # since. Read it again, then decide.
    class ApprovalChangedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
