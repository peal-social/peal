# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The slide video cannot be composed as asked: a slide's image is not a ready image of the workspace's library
    # (`imageNotFound`) or not a JPEG or a PNG (`imageNotSupported`), the voice-over is not a ready audio file whose
    # length is known (`voiceoverNotFound`), the slides would last longer than a slide video may (`tooLong`), or, fitted
    # to the voice-over, each slide would last more (`voiceoverTooLong`) or less (`voiceoverTooShort`) than a slide may.
    # For an edit: it is not a Shotstack Edit Peal sends (`editInvalid`), a library file it names is not a ready file of
    # the workspace (`mediaNotFound`) or not of a kind its asset takes (`mediaNotSupported`), it lasts too long
    # (`editTooLong`), it has too many tracks or clips (`editTooLarge`), or it asks for an output Peal does not render
    # (`outputNotSupported`). Nothing was asked or counted.
    class SlideshowRequestRejectedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::SlideshowRequestRejectedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::SlideshowRejection }, optional: false, nullable: false
    end
  end
end
