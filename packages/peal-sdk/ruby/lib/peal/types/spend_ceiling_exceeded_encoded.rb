# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # The boost would pass the monthly ceiling an owner set for the ad account: its boosts already commit `committed` in
    # the fullest calendar month the run touches, this one would add `requested`, and the ceiling is `ceiling`, all in
    # minor units of `currency`. Nothing was reserved or sent. An owner raises the ceiling in the web app, or the boost
    # is made smaller; Peal never raises a ceiling on its own.
    class SpendCeilingExceededEncoded < Internal::Types::Model
      field :code, -> { String }, optional: true, nullable: false

      field :message, -> { String }, optional: true, nullable: false

      field :request_id, -> { String }, optional: true, nullable: false, api_name: "requestId"

      field :ceiling, -> { Integer }, optional: false, nullable: false

      field :committed, -> { Integer }, optional: false, nullable: false

      field :currency, -> { String }, optional: false, nullable: false

      field :requested, -> { Integer }, optional: false, nullable: false
    end
  end
end
