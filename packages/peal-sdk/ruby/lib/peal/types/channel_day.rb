# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # One day of a channel: its account as Peal read it that UTC day (followers, the accounts it follows, its posts),
    # the views and reach its platform counted for the day, and what the channel's posts published in the range gained.
    class ChannelDay < Internal::Types::Model
      field :date, -> { String }, optional: false, nullable: false

      field :followers, -> { Integer }, optional: false, nullable: true

      field :following, -> { Integer }, optional: false, nullable: true

      field :likes, -> { Integer }, optional: false, nullable: false

      field :posts, -> { Integer }, optional: false, nullable: true

      field :quotes, -> { Integer }, optional: false, nullable: false

      field :reach, -> { Integer }, optional: false, nullable: true

      field :replies, -> { Integer }, optional: false, nullable: false

      field :reposts, -> { Integer }, optional: false, nullable: false

      field :views, -> { Integer }, optional: false, nullable: true
    end
  end
end
