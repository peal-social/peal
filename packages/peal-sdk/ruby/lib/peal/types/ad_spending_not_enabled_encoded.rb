# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # No owner of the workspace allowed this ad account to spend through Peal: an owner turns spending on, with a
    # monthly ceiling, in the web app.
    class AdSpendingNotEnabledEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
