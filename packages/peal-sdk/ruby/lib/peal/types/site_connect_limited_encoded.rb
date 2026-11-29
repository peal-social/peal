# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace tried to connect websites too many times in the last hour. Try again later.
    class SiteConnectLimitedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
