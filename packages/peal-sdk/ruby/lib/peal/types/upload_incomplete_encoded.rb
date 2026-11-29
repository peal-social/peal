# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The file, or one of its parts, has not reached the store yet. Send what is missing, then complete the upload
    # again.
    class UploadIncompleteEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::UploadIncompleteEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
