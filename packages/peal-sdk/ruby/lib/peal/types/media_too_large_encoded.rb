# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The file is larger than Peal stores for its kind: 16 MiB for an image, 1 GiB for a video, 100 MiB for a document
    # or an audio file.
    class MediaTooLargeEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :byte_size, -> { Integer }, optional: false, nullable: false, api_name: "byteSize"

      field :kind, -> { Peal::Types::MediaTooLargeEncodedKind }, optional: false, nullable: false

      field :max_byte_size, -> { Integer }, optional: false, nullable: false, api_name: "maxByteSize"
    end
  end
end
