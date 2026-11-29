# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # Where an article stands. `draft`. `scheduled`: Peal sends it at `scheduledAt`, or at once for a site that
    # publishes it itself. `publishing`: Peal is sending it. `published`: on the site, under its id there
    # (`platformPostId`). `failed`, and why. `unconfirmed`: it may be on the site, which a member checks; Peal never
    # sends it again on its own.
    class ArticleState < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::ArticleStateDraft }, key: "draft"

      member -> { Peal::Types::ArticleStateScheduled }, key: "scheduled"

      member -> { Peal::Types::ArticleStatePublishing }, key: "publishing"

      member -> { Peal::Types::ArticleStatePublished }, key: "published"

      member -> { Peal::Types::ArticleStateFailed }, key: "failed"

      member -> { Peal::Types::ArticleStateUnconfirmed }, key: "unconfirmed"
    end
  end
end
