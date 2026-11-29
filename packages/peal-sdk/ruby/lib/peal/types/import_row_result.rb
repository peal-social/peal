# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What became of one row of a CSV import. `created`: its post was made. `valid`: it was checked and not made (a dry
    # run, or another row kept the file from being imported). `refused`: with what `posts.create` would have answered
    # for it. `unreadable`: with the cells that could not be read.
    class ImportRowResult < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::ImportRowResultCreated }, key: "created"

      member -> { Peal::Types::ImportRowResultValid }, key: "valid"

      member -> { Peal::Types::ImportRowResultRefused }, key: "refused"

      member -> { Peal::Types::ImportRowResultUnreadable }, key: "unreadable"
    end
  end
end
