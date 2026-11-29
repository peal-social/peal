pub use crate::prelude::*;

/// Another account in a conversation, as its platform shows it: its id there, its handle and the name it shows. Peal keeps nothing more of it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct InboxParticipant {
    /// The name the account shows. Null when it shows none.
    #[serde(rename = "displayName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    /// The account's handle on the platform.
    #[serde(default)]
    pub handle: String,
    /// The account's id on the platform.
    #[serde(rename = "platformId")]
    #[serde(default)]
    pub platform_id: String,
}

impl InboxParticipant {
    pub fn builder() -> InboxParticipantBuilder {
        <InboxParticipantBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxParticipantBuilder {
    display_name: Option<String>,
    handle: Option<String>,
    platform_id: Option<String>,
}

impl InboxParticipantBuilder {
    pub fn display_name(mut self, value: impl Into<String>) -> Self {
        self.display_name = Some(value.into());
        self
    }

    pub fn handle(mut self, value: impl Into<String>) -> Self {
        self.handle = Some(value.into());
        self
    }

    pub fn platform_id(mut self, value: impl Into<String>) -> Self {
        self.platform_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`InboxParticipant`].
    /// This method will fail if any of the following fields are not set:
    /// - [`handle`](InboxParticipantBuilder::handle)
    /// - [`platform_id`](InboxParticipantBuilder::platform_id)
    pub fn build(self) -> Result<InboxParticipant, BuildError> {
        Ok(InboxParticipant {
            display_name: self.display_name,
            handle: self
                .handle
                .ok_or_else(|| BuildError::missing_field("handle"))?,
            platform_id: self
                .platform_id
                .ok_or_else(|| BuildError::missing_field("platform_id"))?,
        })
    }
}
