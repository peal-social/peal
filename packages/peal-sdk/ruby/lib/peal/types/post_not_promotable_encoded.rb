# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The post cannot be boosted there. `notPublished`: it is not published on that channel, or the channel was
    # disconnected since. `platform`: Peal boosts posts on Facebook Pages and Instagram only. `connection`: the
    # Instagram account was connected through Instagram Login, which cannot run ads: connect it through its Facebook
    # Page.
    class PostNotPromotableEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :reason, -> { Peal::Types::PostNotPromotableEncodedReason }, optional: false, nullable: false
    end
  end
end
