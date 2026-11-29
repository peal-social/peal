# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The time zone is not an IANA time zone such as Europe/Paris. Offsets such as +01:00 are refused.
    class InvalidTimeZoneEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::InvalidTimeZoneEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :time_zone, -> { String }, optional: false, nullable: false, api_name: "timeZone"
    end
  end
end
