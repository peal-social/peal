# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A TikTok channel's creator, as the composer shows them.
    class TikTokAccount < Internal::Types::Model
      field :posting, -> { Peal::Types::TikTokAccountPosting }, optional: false, nullable: false

      field :takes_photos, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "takesPhotos"
    end
  end
end
