# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # A rule between two options of a platform. `needsOneOf`: when the yes-or-no `field` is true, one of `oneOf` must be
    # true too. `notWith`: when `field` is true, `other` must not have `value`. `neededWith`: `field` is needed while
    # `other` has one of `values`. `onlyWith`: `field` is refused unless `other` has one of `values`.
    class OptionConstraint < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::OptionConstraintNeedsOneOf }, key: "needsOneOf"

      member -> { Peal::Types::OptionConstraintNotWith }, key: "notWith"

      member -> { Peal::Types::OptionConstraintNeededWith }, key: "neededWith"

      member -> { Peal::Types::OptionConstraintOnlyWith }, key: "onlyWith"
    end
  end
end
