# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The platform did not do what was asked, and nothing changed in Peal: asking again is safe.
    class InboxActionFailedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::InboxActionFailedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { String }, optional: false, nullable: false
    end
  end
end
