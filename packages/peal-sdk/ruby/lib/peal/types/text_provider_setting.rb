# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace's text provider, or null when it brought none.
    class TextProviderSetting < Internal::Types::Model
      field :provider, -> { Peal::Types::TextProvider }, optional: false, nullable: true
    end
  end
end
