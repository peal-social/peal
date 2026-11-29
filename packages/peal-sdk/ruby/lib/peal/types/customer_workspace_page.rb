# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A page of the workspaces a partner owns, newest first.
    class CustomerWorkspacePage < Internal::Types::Model
      field :next_, -> { String }, optional: false, nullable: true, api_name: "next"

      field :total, -> { Integer }, optional: false, nullable: false

      field :workspaces, -> { Internal::Types::Array[Peal::Types::CustomerWorkspace] }, optional: false, nullable: false
    end
  end
end
