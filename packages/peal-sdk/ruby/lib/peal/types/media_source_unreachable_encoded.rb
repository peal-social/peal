# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The file could not be fetched from its address: `reason` says why (`unknownHost`, `noAnswer`, `badStatus` with the
    # host's `status`, `tooManyRedirects`, or `tooSlow` when it did not arrive within 90 seconds). Nothing was stored. A
    # file too slow to import can be uploaded instead.
    class MediaSourceUnreachableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::MediaSourceFailure }, optional: false, nullable: false

      field :status, -> { Integer }, optional: false, nullable: true
    end
  end
end
