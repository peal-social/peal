# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Only an endpoint of the `partner` scope hears more than its own workspace, so only it takes `workspaceIds`; a
    # filter is a list of ids, so many at most. `field` names the filter refused: nothing was saved.
    class WebhookFilterRefusedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :field, -> { Peal::Types::WebhookFilterRefusedEncodedField }, optional: false, nullable: false
    end
  end
end
