# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The article's state does not allow this; `state` is the one it has.
    class ArticleStateConflictEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::ArticleStateConflictEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :state, -> { Peal::Types::ArticleStateName }, optional: false, nullable: false
    end
  end
end
