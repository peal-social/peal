# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The comment cannot be kept as it was sent. `problem` names what is wrong with it.
    class CommentInvalidEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::CommentInvalidEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :problem, -> { Peal::Types::CommentProblem }, optional: false, nullable: false
    end
  end
end
