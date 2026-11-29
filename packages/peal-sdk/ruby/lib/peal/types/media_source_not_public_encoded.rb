# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Peal does not fetch this address: it is not an HTTPS URL on the default port, or its host is, or resolves to, an
    # address that is not public, as does a redirect it answered with. Nothing was fetched or stored.
    class MediaSourceNotPublicEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
