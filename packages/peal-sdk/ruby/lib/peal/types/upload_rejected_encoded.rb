# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The stored file does not have the declared size or type. It was deleted, and the media is rejected.
    class UploadRejectedEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::UploadRejectedEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::RejectionReason }, optional: false, nullable: false
    end
  end
end
