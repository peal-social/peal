# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Stripe could not be reached about the workspace's billing, so nothing was deleted or changed. Try again later.
    class BillingUnavailableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :workspace_id, -> { String }, optional: false, nullable: false, api_name: "workspaceId"
    end
  end
end
