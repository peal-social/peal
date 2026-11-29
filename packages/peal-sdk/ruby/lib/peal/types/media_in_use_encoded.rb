# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Posts or articles that are scheduled or publishing show the media, so it may not be deleted: `postIds` lists the
    # posts, `articleIds` the articles. Take them back to draft, remove the media and schedule them again, or wait until
    # they have gone out.
    class MediaInUseEncoded < Internal::Types::Model
      field :tag, -> { Peal::Types::MediaInUseEncodedTag }, optional: false, nullable: false, api_name: "_tag"

      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :post_ids, -> { Internal::Types::Array[String] }, optional: false, nullable: false, api_name: "postIds"

      field :article_ids, -> { Internal::Types::Array[String] }, optional: false, nullable: false, api_name: "articleIds"
    end
  end
end
