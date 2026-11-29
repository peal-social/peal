# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace follows `allowed` feeds, the most it may: delete one before adding another. Nothing was added.
    class TooManyFeedsEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::TooManyFeedsEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false
    end
  end
end
