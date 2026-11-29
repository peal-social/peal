# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The rule's ending leaves no post to make: its `until` date comes before the next post is due (`firstDueAt`), or
    # its `count` is already reached. Nothing was changed.
    class RecyclingEndsTooSoonEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :first_due_at, -> { String }, optional: false, nullable: false, api_name: "firstDueAt"
    end
  end
end
