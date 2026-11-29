# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # One thing that keeps an article from going out; a refusal lists them all at once. `titleMissing`: the title is
    # blank. `titleTooLong`: longer than the site takes (`maximum`). `bodyMissing`: the body holds no text and no image.
    # `bodyInvalid`: the body holds something the editor's document does not. `excerptTooLong`: longer than `maximum`.
    # `tooManyTerms`: more tags or categories than the site takes (`field`, `maximum`). `termInvalid`: a tag or category
    # name is blank, too long, or one the site does not take. `siteTimeInPast`: with `siteStatus` `future`, the time
    # must be ahead. `siteStatusNotTaken`: the site does not take that `siteStatus` (send it at the time with `publish`
    # instead). `timeInPast`: the time asked for has passed. `coverNotImage`: the cover is not an image.
    # `approvalRequired`: the workspace's posts need an approval, which articles cannot have yet.
    class ArticleViolation < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::ArticleViolationTitleMissing }, key: "titleMissing"

      member -> { Peal::Types::ArticleViolationTitleTooLong }, key: "titleTooLong"

      member -> { Peal::Types::ArticleViolationBodyMissing }, key: "bodyMissing"

      member -> { Peal::Types::ArticleViolationBodyInvalid }, key: "bodyInvalid"

      member -> { Peal::Types::ArticleViolationExcerptTooLong }, key: "excerptTooLong"

      member -> { Peal::Types::ArticleViolationTooManyTerms }, key: "tooManyTerms"

      member -> { Peal::Types::ArticleViolationTermInvalid }, key: "termInvalid"

      member -> { Peal::Types::ArticleViolationSiteTimeInPast }, key: "siteTimeInPast"

      member -> { Peal::Types::ArticleViolationSiteStatusNotTaken }, key: "siteStatusNotTaken"

      member -> { Peal::Types::ArticleViolationTimeInPast }, key: "timeInPast"

      member -> { Peal::Types::ArticleViolationCoverNotImage }, key: "coverNotImage"

      member -> { Peal::Types::ArticleViolationApprovalRequired }, key: "approvalRequired"
    end
  end
end
