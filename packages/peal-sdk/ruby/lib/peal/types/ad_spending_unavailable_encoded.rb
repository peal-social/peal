# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # This server offers ads for reading only: its operator has not turned spending on. Nothing was spent or changed.
    class AdSpendingUnavailableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
