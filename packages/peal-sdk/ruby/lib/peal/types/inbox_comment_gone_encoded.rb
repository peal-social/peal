# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The comment is no longer on its platform: it can be neither answered nor moderated.
    class InboxCommentGoneEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::InboxCommentGoneEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"
    end
  end
end
