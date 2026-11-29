# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Set when the row has more or fewer cells than the first line names, as a comma its text did not quote makes it.
    # Such a row is not read at all, and `problems` is empty.
    class ImportRowResultUnreadableCells < Internal::Types::Model
      field :expected, -> { Integer }, optional: false, nullable: false

      field :found, -> { Integer }, optional: false, nullable: false
    end
  end
end
