pub use crate::prelude::*;

/// The channel cannot do this: its platform does not offer it to the account (`unsupported`), or the account must be connected again to allow it (`reconnect`). Nothing was asked of the platform. A direct message past the time its platform takes an answer is `unsupported` with `reason` `windowClosed` and `closedAt`, when the window shut.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct InboxActionUnavailableEncoded {
    /// The kind of object, always `InboxActionUnavailable`.
    #[serde(rename = "_tag")]
    pub tag: InboxActionUnavailableEncodedTag,
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    #[serde(rename = "requestId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The action asked: `read`, `reply`, `withdraw`, `like`, `hide`, `delete` or `privateReply`; `read` or `send` for a direct message.
    #[serde(default)]
    pub ability: String,
    /// When the platform's answer window shut, in UTC (ISO 8601); present only with `reason` `windowClosed`.
    #[serde(rename = "closedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub closed_at: Option<DateTime<FixedOffset>>,
    /// Why, when `standing` does not say it all: `windowClosed` for a direct message past the time the platform takes an answer (24 hours after the person's last message on Messenger and Instagram).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<InboxActionUnavailableReason>,
    /// `unsupported`: the platform does not offer the action to the account. `reconnect`: the account must be connected again to allow it.
    pub standing: InboxActionUnavailableEncodedStanding,
}

impl InboxActionUnavailableEncoded {
    pub fn builder() -> InboxActionUnavailableEncodedBuilder {
        <InboxActionUnavailableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxActionUnavailableEncodedBuilder {
    tag: Option<InboxActionUnavailableEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    ability: Option<String>,
    closed_at: Option<DateTime<FixedOffset>>,
    reason: Option<InboxActionUnavailableReason>,
    standing: Option<InboxActionUnavailableEncodedStanding>,
}

impl InboxActionUnavailableEncodedBuilder {
    pub fn tag(mut self, value: InboxActionUnavailableEncodedTag) -> Self {
        self.tag = Some(value);
        self
    }

    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn message(mut self, value: impl Into<String>) -> Self {
        self.message = Some(value.into());
        self
    }

    pub fn request_id(mut self, value: impl Into<String>) -> Self {
        self.request_id = Some(value.into());
        self
    }

    pub fn ability(mut self, value: impl Into<String>) -> Self {
        self.ability = Some(value.into());
        self
    }

    pub fn closed_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.closed_at = Some(value);
        self
    }

    pub fn reason(mut self, value: InboxActionUnavailableReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn standing(mut self, value: InboxActionUnavailableEncodedStanding) -> Self {
        self.standing = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxActionUnavailableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](InboxActionUnavailableEncodedBuilder::tag)
    /// - [`ability`](InboxActionUnavailableEncodedBuilder::ability)
    /// - [`standing`](InboxActionUnavailableEncodedBuilder::standing)
    pub fn build(self) -> Result<InboxActionUnavailableEncoded, BuildError> {
        Ok(InboxActionUnavailableEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            ability: self
                .ability
                .ok_or_else(|| BuildError::missing_field("ability"))?,
            closed_at: self.closed_at,
            reason: self.reason,
            standing: self
                .standing
                .ok_or_else(|| BuildError::missing_field("standing"))?,
        })
    }
}
