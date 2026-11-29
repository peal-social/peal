pub use crate::prelude::*;

/// The location's reply to a review, as the platform shows it, whoever wrote it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct InboxOwnerReply {
    /// Where Google's moderation has the reply. Null when the platform does not say.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moderation: Option<InboxOwnerReplyModeration>,
    /// The reply, in plain text.
    #[serde(default)]
    pub text: String,
    /// When the reply was last changed, in UTC (ISO 8601).
    #[serde(rename = "updatedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub updated_at: DateTime<FixedOffset>,
}

impl InboxOwnerReply {
    pub fn builder() -> InboxOwnerReplyBuilder {
        <InboxOwnerReplyBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxOwnerReplyBuilder {
    moderation: Option<InboxOwnerReplyModeration>,
    text: Option<String>,
    updated_at: Option<DateTime<FixedOffset>>,
}

impl InboxOwnerReplyBuilder {
    pub fn moderation(mut self, value: InboxOwnerReplyModeration) -> Self {
        self.moderation = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    pub fn updated_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.updated_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxOwnerReply`].
    /// This method will fail if any of the following fields are not set:
    /// - [`text`](InboxOwnerReplyBuilder::text)
    /// - [`updated_at`](InboxOwnerReplyBuilder::updated_at)
    pub fn build(self) -> Result<InboxOwnerReply, BuildError> {
        Ok(InboxOwnerReply {
            moderation: self.moderation,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
            updated_at: self
                .updated_at
                .ok_or_else(|| BuildError::missing_field("updated_at"))?,
        })
    }
}
