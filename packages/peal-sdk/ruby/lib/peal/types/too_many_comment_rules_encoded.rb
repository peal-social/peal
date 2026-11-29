# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace keeps `allowed` comment rules active or paused, the most it may: stop one before starting another.
    # Nothing was started.
    class TooManyCommentRulesEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::TooManyCommentRulesEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :allowed, -> { Integer }, optional: false, nullable: false
    end
  end
end
