pub use crate::prelude::*;

/// A line of the ads audit trail: a decision about spending or a change to a boost, with who made it and the amounts.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AdAuditEntry {
    /// The id of the ad account the entry is about; null when it is about none.
    #[serde(rename = "accountId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    /// What happened.
    pub action: AdAuditAction,
    /// The amounts the entry records, by name (`ceiling`, `previousCeiling`, `budget`, `committed`), in the minor units of `currency`.
    #[serde(default)]
    pub amounts: HashMap<String, i64>,
    /// When it happened, in UTC (ISO 8601).
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub at: DateTime<FixedOffset>,
    /// The id of the boost the entry is about; null when it is about none.
    #[serde(rename = "boostId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub boost_id: Option<String>,
    /// Who did it: a member, or an API key. Null for what Peal's own jobs found (a start confirmed, an end, a failure), and once the member's account is closed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<AdAuditEntryBy>,
    /// The currency of `amounts`, an ISO 4217 code in capitals; null when the entry gives none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub currency: Option<String>,
    /// The entry's id.
    #[serde(default)]
    pub id: String,
}

impl AdAuditEntry {
    pub fn builder() -> AdAuditEntryBuilder {
        <AdAuditEntryBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdAuditEntryBuilder {
    account_id: Option<String>,
    action: Option<AdAuditAction>,
    amounts: Option<HashMap<String, i64>>,
    at: Option<DateTime<FixedOffset>>,
    boost_id: Option<String>,
    by: Option<AdAuditEntryBy>,
    currency: Option<String>,
    id: Option<String>,
}

impl AdAuditEntryBuilder {
    pub fn account_id(mut self, value: impl Into<String>) -> Self {
        self.account_id = Some(value.into());
        self
    }

    pub fn action(mut self, value: AdAuditAction) -> Self {
        self.action = Some(value);
        self
    }

    pub fn amounts(mut self, value: HashMap<String, i64>) -> Self {
        self.amounts = Some(value);
        self
    }

    pub fn at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.at = Some(value);
        self
    }

    pub fn boost_id(mut self, value: impl Into<String>) -> Self {
        self.boost_id = Some(value.into());
        self
    }

    pub fn by(mut self, value: AdAuditEntryBy) -> Self {
        self.by = Some(value);
        self
    }

    pub fn currency(mut self, value: impl Into<String>) -> Self {
        self.currency = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`AdAuditEntry`].
    /// This method will fail if any of the following fields are not set:
    /// - [`action`](AdAuditEntryBuilder::action)
    /// - [`amounts`](AdAuditEntryBuilder::amounts)
    /// - [`at`](AdAuditEntryBuilder::at)
    /// - [`id`](AdAuditEntryBuilder::id)
    pub fn build(self) -> Result<AdAuditEntry, BuildError> {
        Ok(AdAuditEntry {
            account_id: self.account_id,
            action: self
                .action
                .ok_or_else(|| BuildError::missing_field("action"))?,
            amounts: self
                .amounts
                .ok_or_else(|| BuildError::missing_field("amounts"))?,
            at: self.at.ok_or_else(|| BuildError::missing_field("at"))?,
            boost_id: self.boost_id,
            by: self.by,
            currency: self.currency,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
        })
    }
}
