# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The default options of a channel, which a workspace's new posts take there when they give none.
    class ChannelDefaults < Internal::Types::Model
      field :options, -> { Peal::Types::TargetOptions }, optional: false, nullable: true
    end
  end
end
