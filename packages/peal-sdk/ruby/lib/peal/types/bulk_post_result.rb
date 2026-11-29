# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What became of one post of a bulk request: `created`, with the post, or `refused`, with why.
    class BulkPostResult < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::BulkPostResultCreated }, key: "created"

      member -> { Peal::Types::BulkPostResultRefused }, key: "refused"
    end
  end
end
