# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A workspace's inbox threads that wait for an answer, counted.
    class OverviewInbox < Internal::Types::Model
      field :unanswered, -> { Integer }, optional: false, nullable: false
    end
  end
end
