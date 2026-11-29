pub use crate::prelude::*;

/// What some ads did over some days, as their network counted them.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PaidTotals {
    /// Clicks on the ads, as the network counts them.
    #[serde(default)]
    pub clicks: i64,
    /// How many times the ads were shown.
    #[serde(default)]
    pub impressions: i64,
    /// The sum of each day's reach, the people who saw the ads that day: someone seen on several days counts on each. 0 where the account's `capabilities.reach` is false.
    #[serde(default)]
    pub reach: i64,
    /// Reactions, comments and shares the network counts on the promoted post. Null when it reported none, which is not zero, and where the account's `capabilities.results` is false.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub results: Option<i64>,
    /// What the ads spent, in the ad account's currency's minor units.
    #[serde(default)]
    pub spend: i64,
}

impl PaidTotals {
    pub fn builder() -> PaidTotalsBuilder {
        <PaidTotalsBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PaidTotalsBuilder {
    clicks: Option<i64>,
    impressions: Option<i64>,
    reach: Option<i64>,
    results: Option<i64>,
    spend: Option<i64>,
}

impl PaidTotalsBuilder {
    pub fn clicks(mut self, value: i64) -> Self {
        self.clicks = Some(value);
        self
    }

    pub fn impressions(mut self, value: i64) -> Self {
        self.impressions = Some(value);
        self
    }

    pub fn reach(mut self, value: i64) -> Self {
        self.reach = Some(value);
        self
    }

    pub fn results(mut self, value: i64) -> Self {
        self.results = Some(value);
        self
    }

    pub fn spend(mut self, value: i64) -> Self {
        self.spend = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PaidTotals`].
    /// This method will fail if any of the following fields are not set:
    /// - [`clicks`](PaidTotalsBuilder::clicks)
    /// - [`impressions`](PaidTotalsBuilder::impressions)
    /// - [`reach`](PaidTotalsBuilder::reach)
    /// - [`spend`](PaidTotalsBuilder::spend)
    pub fn build(self) -> Result<PaidTotals, BuildError> {
        Ok(PaidTotals {
            clicks: self
                .clicks
                .ok_or_else(|| BuildError::missing_field("clicks"))?,
            impressions: self
                .impressions
                .ok_or_else(|| BuildError::missing_field("impressions"))?,
            reach: self
                .reach
                .ok_or_else(|| BuildError::missing_field("reach"))?,
            results: self.results,
            spend: self
                .spend
                .ok_or_else(|| BuildError::missing_field("spend"))?,
        })
    }
}
