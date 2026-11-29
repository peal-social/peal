# frozen_string_literal: true

require_relative "../../peal"

module Peal
  module Types
    # What a channel's own account narrows in its platform's rules. `optionValues`: an option takes only some of its
    # values. `optionFixed`: a yes-or-no option must have one value. `videoDuration`: the longest video.
    # `mediaTypesRefused`: file types refused on the channel. `optionNeedsReconnect`: an option refused until the
    # channel is connected again, to grant what it needs. `partsNeedReconnect`: a first comment refused until then.
    class AccountRestriction < Internal::Types::Model
      extend Peal::Internal::Types::Union

      discriminant :_tag

      member -> { Peal::Types::AccountRestrictionOptionValues }, key: "optionValues"

      member -> { Peal::Types::AccountRestrictionOptionFixed }, key: "optionFixed"

      member -> { Peal::Types::AccountRestrictionVideoDuration }, key: "videoDuration"

      member -> { Peal::Types::AccountRestrictionMediaTypesRefused }, key: "mediaTypesRefused"

      member -> { Peal::Types::AccountRestrictionOptionNeedsReconnect }, key: "optionNeedsReconnect"

      member -> { Peal::Types::AccountRestrictionPartsNeedReconnect }, key: "partsNeedReconnect"
    end
  end
end
