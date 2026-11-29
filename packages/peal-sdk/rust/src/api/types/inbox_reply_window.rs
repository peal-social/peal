pub use crate::prelude::*;

/// Whether the platform still lets the account answer a conversation, and until when.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct InboxReplyWindow {
    /// Until when the account may answer, in UTC (ISO 8601): on Messenger and Instagram, 24 hours after the person's last message, less a minute. Null on Mastodon and Bluesky, which set no window.
    #[serde(rename = "closesAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub closes_at: Option<DateTime<FixedOffset>>,
    /// Whether the account may answer now. A conversation nobody else wrote in is never open.
    #[serde(default)]
    pub open: bool,
    /// Until when a member signed in to Peal's web app in person may answer past `closesAt`, with Meta's Human Agent tag, in UTC (ISO 8601): 7 days after the person's last message, less a minute, on Messenger and Instagram where the server's Meta app holds that feature. An API key, an application (MCP, the command line), staff acting as a member and a rule never may. Null where there is no such window.
    #[serde(rename = "personClosesAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub person_closes_at: Option<DateTime<FixedOffset>>,
}

impl InboxReplyWindow {
    pub fn builder() -> InboxReplyWindowBuilder {
        <InboxReplyWindowBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxReplyWindowBuilder {
    closes_at: Option<DateTime<FixedOffset>>,
    open: Option<bool>,
    person_closes_at: Option<DateTime<FixedOffset>>,
}

impl InboxReplyWindowBuilder {
    pub fn closes_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.closes_at = Some(value);
        self
    }

    pub fn open(mut self, value: bool) -> Self {
        self.open = Some(value);
        self
    }

    pub fn person_closes_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.person_closes_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`InboxReplyWindow`].
    /// This method will fail if any of the following fields are not set:
    /// - [`open`](InboxReplyWindowBuilder::open)
    pub fn build(self) -> Result<InboxReplyWindow, BuildError> {
        Ok(InboxReplyWindow {
            closes_at: self.closes_at,
            open: self.open.ok_or_else(|| BuildError::missing_field("open"))?,
            person_closes_at: self.person_closes_at,
        })
    }
}
