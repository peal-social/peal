# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post cannot repeat, for `reason`: it is a draft, waits for an approval or was cancelled; another rule repeats
    # it already (stop that one first); a rule made it; or none of its channels is connected any more.
    class PostNotRecyclableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :post_id, -> { String }, optional: false, nullable: false, api_name: "postId"

      field :reason, -> { Peal::Types::NotRecyclableReason }, optional: false, nullable: false
    end
  end
end
