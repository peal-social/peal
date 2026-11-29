# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The boost stands where this cannot be done (`state`): a boost that failed, ended or was stopped does not run
    # again, and only a paused one resumes.
    class BoostStateConflictEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :state, -> { String }, optional: false, nullable: false
    end
  end
end
