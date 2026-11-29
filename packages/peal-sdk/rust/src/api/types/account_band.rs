pub use crate::prelude::*;

/// A band of the account ladder: the accounts up to `upTo`, each at `monthly`.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AccountBand {
    /// What each account of the band costs a month, in cents excluding tax.
    #[serde(default)]
    pub monthly: i64,
    /// The last account the band holds, counted from a billing account's first. Null for no end.
    #[serde(rename = "upTo")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub up_to: Option<i64>,
}

impl AccountBand {
    pub fn builder() -> AccountBandBuilder {
        <AccountBandBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AccountBandBuilder {
    monthly: Option<i64>,
    up_to: Option<i64>,
}

impl AccountBandBuilder {
    pub fn monthly(mut self, value: i64) -> Self {
        self.monthly = Some(value);
        self
    }

    pub fn up_to(mut self, value: i64) -> Self {
        self.up_to = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AccountBand`].
    /// This method will fail if any of the following fields are not set:
    /// - [`monthly`](AccountBandBuilder::monthly)
    pub fn build(self) -> Result<AccountBand, BuildError> {
        Ok(AccountBand {
            monthly: self
                .monthly
                .ok_or_else(|| BuildError::missing_field("monthly"))?,
            up_to: self.up_to,
        })
    }
}
