# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What asking to unpublish a whole post made: a change on each channel where it can be, and why not on the others.
    class PostUnpublish < Internal::Types::Model
      field :changes, -> { Internal::Types::Array[Peal::Types::LivePostChange] }, optional: false, nullable: false

      field :refused, -> { Internal::Types::Array[Peal::Types::LivePostRefusedTarget] }, optional: false, nullable: false
    end
  end
end
