pub use crate::prelude::*;

/// An offer to hand a workspace to another payer, not yet taken.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct BillingTransfer {
    /// When the offer lapses, 7 days after it was made, in UTC (ISO 8601).
    #[serde(rename = "expiresAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub expires_at: DateTime<FixedOffset>,
    /// When the offer was made, in UTC (ISO 8601).
    #[serde(rename = "offeredAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub offered_at: DateTime<FixedOffset>,
    /// The user id of the payer who made the offer.
    #[serde(rename = "offeredBy")]
    #[serde(default)]
    pub offered_by: String,
    /// The user id of the other owner of the workspace, who becomes its payer by accepting.
    #[serde(rename = "toUserId")]
    #[serde(default)]
    pub to_user_id: String,
}

impl BillingTransfer {
    pub fn builder() -> BillingTransferBuilder {
        <BillingTransferBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BillingTransferBuilder {
    expires_at: Option<DateTime<FixedOffset>>,
    offered_at: Option<DateTime<FixedOffset>>,
    offered_by: Option<String>,
    to_user_id: Option<String>,
}

impl BillingTransferBuilder {
    pub fn expires_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.expires_at = Some(value);
        self
    }

    pub fn offered_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.offered_at = Some(value);
        self
    }

    pub fn offered_by(mut self, value: impl Into<String>) -> Self {
        self.offered_by = Some(value.into());
        self
    }

    pub fn to_user_id(mut self, value: impl Into<String>) -> Self {
        self.to_user_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`BillingTransfer`].
    /// This method will fail if any of the following fields are not set:
    /// - [`expires_at`](BillingTransferBuilder::expires_at)
    /// - [`offered_at`](BillingTransferBuilder::offered_at)
    /// - [`offered_by`](BillingTransferBuilder::offered_by)
    /// - [`to_user_id`](BillingTransferBuilder::to_user_id)
    pub fn build(self) -> Result<BillingTransfer, BuildError> {
        Ok(BillingTransfer {
            expires_at: self
                .expires_at
                .ok_or_else(|| BuildError::missing_field("expires_at"))?,
            offered_at: self
                .offered_at
                .ok_or_else(|| BuildError::missing_field("offered_at"))?,
            offered_by: self
                .offered_by
                .ok_or_else(|| BuildError::missing_field("offered_by"))?,
            to_user_id: self
                .to_user_id
                .ok_or_else(|| BuildError::missing_field("to_user_id"))?,
        })
    }
}
