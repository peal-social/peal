# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The website was not connected; `reason` says why. Nothing was saved.
    class SiteNotConnectedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::SiteNotConnectedReason }, optional: false, nullable: false
    end
  end
end
