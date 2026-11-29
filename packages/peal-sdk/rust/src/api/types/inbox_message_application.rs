pub use crate::prelude::*;

/// An application (an OAuth client) the workspace's owner let read and answer its direct messages.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct InboxMessageApplication {
    /// The application's OAuth client id.
    #[serde(rename = "clientId")]
    #[serde(default)]
    pub client_id: String,
    /// When the owner allowed it, in UTC (ISO 8601).
    #[serde(rename = "grantedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub granted_at: DateTime<FixedOffset>,
    /// The user id of the owner who allowed it. Null once their account is closed.
    #[serde(rename = "grantedBy")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub granted_by: Option<String>,
}

impl InboxMessageApplication {
    pub fn builder() -> InboxMessageApplicationBuilder {
        <InboxMessageApplicationBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxMessageApplicationBuilder {
    client_id: Option<String>,
    granted_at: Option<DateTime<FixedOffset>>,
    granted_by: Option<String>,
}

impl InboxMessageApplicationBuilder {
    pub fn client_id(mut self, value: impl Into<String>) -> Self {
        self.client_id = Some(value.into());
        self
    }

    pub fn granted_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.granted_at = Some(value);
        self
    }

    pub fn granted_by(mut self, value: impl Into<String>) -> Self {
        self.granted_by = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`InboxMessageApplication`].
    /// This method will fail if any of the following fields are not set:
    /// - [`client_id`](InboxMessageApplicationBuilder::client_id)
    /// - [`granted_at`](InboxMessageApplicationBuilder::granted_at)
    pub fn build(self) -> Result<InboxMessageApplication, BuildError> {
        Ok(InboxMessageApplication {
            client_id: self
                .client_id
                .ok_or_else(|| BuildError::missing_field("client_id"))?,
            granted_at: self
                .granted_at
                .ok_or_else(|| BuildError::missing_field("granted_at"))?,
            granted_by: self.granted_by,
        })
    }
}
