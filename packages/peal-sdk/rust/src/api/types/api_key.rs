pub use crate::prelude::*;

/// An API key as listed. Never the key itself, which is shown once.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ApiKey {
    /// When the key was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The member who made the key. Null for a key made before Peal recorded who made each key, or whose maker is no longer a member: a member's keys stop working once they leave the workspace.
    #[serde(rename = "createdBy")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<ApiKeyMaker>,
    /// When the key stops working, in UTC (ISO 8601). Null for a key that works until it is revoked.
    #[serde(rename = "expiresAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub expires_at: Option<DateTime<FixedOffset>>,
    /// The key's id.
    #[serde(default)]
    pub id: String,
    /// The key's name.
    #[serde(default)]
    pub name: String,
    /// What the key may do.
    #[serde(default)]
    pub permissions: Vec<Permission>,
    /// The key's first characters, prefix included, to tell keys apart. Null when none were kept.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<String>,
}

impl ApiKey {
    pub fn builder() -> ApiKeyBuilder {
        <ApiKeyBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ApiKeyBuilder {
    created_at: Option<DateTime<FixedOffset>>,
    created_by: Option<ApiKeyMaker>,
    expires_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    name: Option<String>,
    permissions: Option<Vec<Permission>>,
    start: Option<String>,
}

impl ApiKeyBuilder {
    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn created_by(mut self, value: ApiKeyMaker) -> Self {
        self.created_by = Some(value);
        self
    }

    pub fn expires_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.expires_at = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn permissions(mut self, value: Vec<Permission>) -> Self {
        self.permissions = Some(value);
        self
    }

    pub fn start(mut self, value: impl Into<String>) -> Self {
        self.start = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ApiKey`].
    /// This method will fail if any of the following fields are not set:
    /// - [`created_at`](ApiKeyBuilder::created_at)
    /// - [`id`](ApiKeyBuilder::id)
    /// - [`name`](ApiKeyBuilder::name)
    /// - [`permissions`](ApiKeyBuilder::permissions)
    pub fn build(self) -> Result<ApiKey, BuildError> {
        Ok(ApiKey {
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            created_by: self.created_by,
            expires_at: self.expires_at,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            permissions: self
                .permissions
                .ok_or_else(|| BuildError::missing_field("permissions"))?,
            start: self.start,
        })
    }
}
