# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post's status does not allow this: only a draft is edited or given channels, and a post that finished or was
    # cancelled stays as it is. `status` is the status it has.
    class PostStatusConflictEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::PostStatusConflictEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :status, -> { Peal::Types::PostStatus }, optional: false, nullable: false
    end
  end
end
