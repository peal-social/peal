pub use crate::prelude::*;

/// A member's sign-in to an ad network, through which Peal reads the ad accounts it reaches. Its token is never answered.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AdConnection {
    /// Whether the network still takes the sign-in.
    pub access: AdAccess,
    /// When the sign-in was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// When the network said the sign-in ends, in UTC (ISO 8601); null when it gave no end.
    #[serde(rename = "expiresAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub expires_at: Option<DateTime<FixedOffset>>,
    /// The user id of the member who signed in; null once their account is closed.
    #[serde(rename = "grantedBy")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub granted_by: Option<String>,
    /// The sign-in's id.
    #[serde(default)]
    pub id: String,
    /// Whether the person allowed what making and running ads takes, on a server that offers spending. Always false on Google Ads, which Peal only reads.
    #[serde(rename = "maySpend")]
    #[serde(default)]
    pub may_spend: bool,
    /// The ad network signed in to.
    pub network: AdNetwork,
}

impl AdConnection {
    pub fn builder() -> AdConnectionBuilder {
        <AdConnectionBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdConnectionBuilder {
    access: Option<AdAccess>,
    created_at: Option<DateTime<FixedOffset>>,
    expires_at: Option<DateTime<FixedOffset>>,
    granted_by: Option<String>,
    id: Option<String>,
    may_spend: Option<bool>,
    network: Option<AdNetwork>,
}

impl AdConnectionBuilder {
    pub fn access(mut self, value: AdAccess) -> Self {
        self.access = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn expires_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.expires_at = Some(value);
        self
    }

    pub fn granted_by(mut self, value: impl Into<String>) -> Self {
        self.granted_by = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn may_spend(mut self, value: bool) -> Self {
        self.may_spend = Some(value);
        self
    }

    pub fn network(mut self, value: AdNetwork) -> Self {
        self.network = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdConnection`].
    /// This method will fail if any of the following fields are not set:
    /// - [`access`](AdConnectionBuilder::access)
    /// - [`created_at`](AdConnectionBuilder::created_at)
    /// - [`id`](AdConnectionBuilder::id)
    /// - [`may_spend`](AdConnectionBuilder::may_spend)
    /// - [`network`](AdConnectionBuilder::network)
    pub fn build(self) -> Result<AdConnection, BuildError> {
        Ok(AdConnection {
            access: self
                .access
                .ok_or_else(|| BuildError::missing_field("access"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            expires_at: self.expires_at,
            granted_by: self.granted_by,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            may_spend: self
                .may_spend
                .ok_or_else(|| BuildError::missing_field("may_spend"))?,
            network: self
                .network
                .ok_or_else(|| BuildError::missing_field("network"))?,
        })
    }
}
