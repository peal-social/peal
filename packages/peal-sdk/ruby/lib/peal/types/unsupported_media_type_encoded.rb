# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Peal does not store files of this content type. It takes JPEG, PNG, GIF and WebP images, MP4 and QuickTime videos,
    # PDF documents, and MP3, M4A and WAV audio.
    class UnsupportedMediaTypeEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :content_type, -> { String }, optional: false, nullable: false, api_name: "contentType"
    end
  end
end
