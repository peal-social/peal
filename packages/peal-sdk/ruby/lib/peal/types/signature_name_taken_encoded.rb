# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace already has a signature of this name, whatever its case. Nothing was changed.
    class SignatureNameTakenEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::SignatureNameTakenEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
