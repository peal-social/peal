# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A kind of post whose rules differ from a feed post's on its platform, chosen by the options' `format`: its images
    # and videos, and whether the post's text goes out with it. The text, when sent, is limited as `text` says. A format
    # takes no parts after the first.
    class PostFormatCapabilities < Internal::Types::Model
      field :description, -> { String }, optional: false, nullable: false

      field :media, -> { Peal::Types::MediaCapabilities }, optional: false, nullable: false

      field :name, -> { String }, optional: false, nullable: false

      field :sends_text, -> { Internal::Types::Boolean }, optional: false, nullable: false, api_name: "sendsText"
    end
  end
end
