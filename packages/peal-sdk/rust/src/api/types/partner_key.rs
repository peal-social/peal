pub use crate::prelude::*;

/// A partner key as listed. Never the key itself, which is shown once.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PartnerKey {
    /// When the key was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The member of the home workspace who made the key. Null once they closed their account or are no longer a member: a partner key stops working once its maker leaves the home workspace or may no longer manage the partner account.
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
    /// What the key may do in each workspace the partner owns.
    #[serde(default)]
    pub permissions: Vec<Permission>,
    /// What the key may do with those workspaces themselves.
    #[serde(default)]
    pub scopes: Vec<PartnerScope>,
    /// The key's first characters, prefix included, to tell keys apart.
    #[serde(default)]
    pub start: String,
}

impl PartnerKey {
    pub fn builder() -> PartnerKeyBuilder {
        <PartnerKeyBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerKeyBuilder {
    created_at: Option<DateTime<FixedOffset>>,
    created_by: Option<ApiKeyMaker>,
    expires_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    name: Option<String>,
    permissions: Option<Vec<Permission>>,
    scopes: Option<Vec<PartnerScope>>,
    start: Option<String>,
}

impl PartnerKeyBuilder {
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

    pub fn scopes(mut self, value: Vec<PartnerScope>) -> Self {
        self.scopes = Some(value);
        self
    }

    pub fn start(mut self, value: impl Into<String>) -> Self {
        self.start = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`PartnerKey`].
    /// This method will fail if any of the following fields are not set:
    /// - [`created_at`](PartnerKeyBuilder::created_at)
    /// - [`id`](PartnerKeyBuilder::id)
    /// - [`name`](PartnerKeyBuilder::name)
    /// - [`permissions`](PartnerKeyBuilder::permissions)
    /// - [`scopes`](PartnerKeyBuilder::scopes)
    /// - [`start`](PartnerKeyBuilder::start)
    pub fn build(self) -> Result<PartnerKey, BuildError> {
        Ok(PartnerKey {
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
            scopes: self
                .scopes
                .ok_or_else(|| BuildError::missing_field("scopes"))?,
            start: self
                .start
                .ok_or_else(|| BuildError::missing_field("start"))?,
        })
    }
}
