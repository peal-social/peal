# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # One slide of a slide video: an image, with an optional caption and motion.
    class Slide < Internal::Types::Model
      field :caption, -> { String }, optional: true, nullable: false

      field :media_id, -> { String }, optional: false, nullable: false, api_name: "mediaId"

      field :motion, -> { Peal::Types::SlideMotion }, optional: true, nullable: false
    end
  end
end
