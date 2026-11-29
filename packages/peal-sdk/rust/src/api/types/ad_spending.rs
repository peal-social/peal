pub use crate::prelude::*;

/// An ad account with what its boosts made through Peal commit this month, against its monthly ceiling.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AdSpending {
    /// The ad account.
    pub account: AdAccount,
    /// What the account's boosts made through Peal commit in the current calendar month of its time zone, in its currency's minor units. Above `monthlyCeiling` when the ceiling was lowered under running boosts.
    #[serde(rename = "committedThisMonth")]
    #[serde(default)]
    pub committed_this_month: i64,
}

impl AdSpending {
    pub fn builder() -> AdSpendingBuilder {
        <AdSpendingBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdSpendingBuilder {
    account: Option<AdAccount>,
    committed_this_month: Option<i64>,
}

impl AdSpendingBuilder {
    pub fn account(mut self, value: AdAccount) -> Self {
        self.account = Some(value);
        self
    }

    pub fn committed_this_month(mut self, value: i64) -> Self {
        self.committed_this_month = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdSpending`].
    /// This method will fail if any of the following fields are not set:
    /// - [`account`](AdSpendingBuilder::account)
    /// - [`committed_this_month`](AdSpendingBuilder::committed_this_month)
    pub fn build(self) -> Result<AdSpending, BuildError> {
        Ok(AdSpending {
            account: self
                .account
                .ok_or_else(|| BuildError::missing_field("account"))?,
            committed_this_month: self
                .committed_this_month
                .ok_or_else(|| BuildError::missing_field("committed_this_month"))?,
        })
    }
}
