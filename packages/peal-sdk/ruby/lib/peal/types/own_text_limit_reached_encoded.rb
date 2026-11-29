# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The workspace sent its own text provider `dailyLimit` requests today, the most a day allows, whatever each ended
    # with; ask again from `resetsAt`. Nothing of Peal's assistant requests was spent.
    class OwnTextLimitReachedEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :daily_limit, -> { Integer }, optional: false, nullable: false, api_name: "dailyLimit"

      field :resets_at, -> { String }, optional: false, nullable: false, api_name: "resetsAt"
    end
  end
end
