# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The words of a post's text a comment is about. Positions count UTF-16 code units from the start of the text, from
    # 0.
    class CommentSelection < Internal::Types::Model
      field :located, -> { Peal::Types::CommentSelectionLocated }, optional: false, nullable: true

      field :quote, -> { String }, optional: false, nullable: false

      field :start, -> { Integer }, optional: false, nullable: false
    end
  end
end
