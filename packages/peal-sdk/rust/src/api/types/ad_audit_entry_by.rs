pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AdAuditEntryBy {
    /// The id of the user or of the API key.
    #[serde(default)]
    pub id: String,
    /// `user` for a member, `apiKey` for an API key.
    pub kind: AdAuditEntryByKind,
    /// The client id of the application that acted for the member, when one did; null otherwise.
    #[serde(rename = "viaClient")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via_client: Option<String>,
}

impl AdAuditEntryBy {
    pub fn builder() -> AdAuditEntryByBuilder {
        <AdAuditEntryByBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdAuditEntryByBuilder {
    id: Option<String>,
    kind: Option<AdAuditEntryByKind>,
    via_client: Option<String>,
}

impl AdAuditEntryByBuilder {
    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn kind(mut self, value: AdAuditEntryByKind) -> Self {
        self.kind = Some(value);
        self
    }

    pub fn via_client(mut self, value: impl Into<String>) -> Self {
        self.via_client = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`AdAuditEntryBy`].
    /// This method will fail if any of the following fields are not set:
    /// - [`id`](AdAuditEntryByBuilder::id)
    /// - [`kind`](AdAuditEntryByBuilder::kind)
    pub fn build(self) -> Result<AdAuditEntryBy, BuildError> {
        Ok(AdAuditEntryBy {
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
            via_client: self.via_client,
        })
    }
}
