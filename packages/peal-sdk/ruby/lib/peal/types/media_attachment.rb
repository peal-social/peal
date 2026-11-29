# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # An image or a video of the workspace's media library, shown with the post.
    class MediaAttachment < Internal::Types::Model
      field :alt_text, -> { String }, optional: false, nullable: false, api_name: "altText"

      field :media_id, -> { String }, optional: false, nullable: false, api_name: "mediaId"
    end
  end
end
