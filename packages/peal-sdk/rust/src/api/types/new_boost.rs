pub use crate::prelude::*;

/// A boost as asked for: which published post, on which channel and ad account, for whom, with what budget and over which days. `quoteBoost` checks one, `createBoost` makes it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct NewBoost {
    /// The id of the ad account to spend from, as `listAccounts` answers it. An owner must have allowed it to spend.
    #[serde(rename = "accountId")]
    #[serde(default)]
    pub account_id: String,
    /// Who the boost is shown to.
    #[serde(default)]
    pub audience: BoostAudience,
    /// Who benefits from the ad, 1 to 512 characters. Required when the audience is in the European Union.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub beneficiary: Option<String>,
    /// The boost's budget.
    pub budget: BoostBudget,
    /// The id of the channel the post is boosted on, one it was published on: a Facebook Page, or an Instagram account connected through its Page.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The budget's currency, an ISO 4217 code in capitals, which must be the ad account's.
    #[serde(default)]
    pub currency: String,
    /// When the run ends, in UTC (ISO 8601). Required: a boost never runs without an end, and runs 90 days at most.
    #[serde(rename = "endsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub ends_at: DateTime<FixedOffset>,
    /// Who pays for the ad, 1 to 512 characters. Required when the audience is in the European Union.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payer: Option<String>,
    /// The id of the published post to boost.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// What the ad is about. Only `none` is taken.
    #[serde(rename = "specialAdCategory")]
    pub special_ad_category: SpecialAdCategory,
    /// When the run starts, in UTC (ISO 8601), at most 30 days ahead; now when left out.
    #[serde(rename = "startsAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub starts_at: Option<DateTime<FixedOffset>>,
}

impl NewBoost {
    pub fn builder() -> NewBoostBuilder {
        <NewBoostBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewBoostBuilder {
    account_id: Option<String>,
    audience: Option<BoostAudience>,
    beneficiary: Option<String>,
    budget: Option<BoostBudget>,
    channel_id: Option<String>,
    currency: Option<String>,
    ends_at: Option<DateTime<FixedOffset>>,
    payer: Option<String>,
    post_id: Option<String>,
    special_ad_category: Option<SpecialAdCategory>,
    starts_at: Option<DateTime<FixedOffset>>,
}

impl NewBoostBuilder {
    pub fn account_id(mut self, value: impl Into<String>) -> Self {
        self.account_id = Some(value.into());
        self
    }

    pub fn audience(mut self, value: BoostAudience) -> Self {
        self.audience = Some(value);
        self
    }

    pub fn beneficiary(mut self, value: impl Into<String>) -> Self {
        self.beneficiary = Some(value.into());
        self
    }

    pub fn budget(mut self, value: BoostBudget) -> Self {
        self.budget = Some(value);
        self
    }

    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn currency(mut self, value: impl Into<String>) -> Self {
        self.currency = Some(value.into());
        self
    }

    pub fn ends_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.ends_at = Some(value);
        self
    }

    pub fn payer(mut self, value: impl Into<String>) -> Self {
        self.payer = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn special_ad_category(mut self, value: SpecialAdCategory) -> Self {
        self.special_ad_category = Some(value);
        self
    }

    pub fn starts_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.starts_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`NewBoost`].
    /// This method will fail if any of the following fields are not set:
    /// - [`account_id`](NewBoostBuilder::account_id)
    /// - [`audience`](NewBoostBuilder::audience)
    /// - [`budget`](NewBoostBuilder::budget)
    /// - [`channel_id`](NewBoostBuilder::channel_id)
    /// - [`currency`](NewBoostBuilder::currency)
    /// - [`ends_at`](NewBoostBuilder::ends_at)
    /// - [`post_id`](NewBoostBuilder::post_id)
    /// - [`special_ad_category`](NewBoostBuilder::special_ad_category)
    pub fn build(self) -> Result<NewBoost, BuildError> {
        Ok(NewBoost {
            account_id: self
                .account_id
                .ok_or_else(|| BuildError::missing_field("account_id"))?,
            audience: self
                .audience
                .ok_or_else(|| BuildError::missing_field("audience"))?,
            beneficiary: self.beneficiary,
            budget: self
                .budget
                .ok_or_else(|| BuildError::missing_field("budget"))?,
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            currency: self
                .currency
                .ok_or_else(|| BuildError::missing_field("currency"))?,
            ends_at: self
                .ends_at
                .ok_or_else(|| BuildError::missing_field("ends_at"))?,
            payer: self.payer,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            special_ad_category: self
                .special_ad_category
                .ok_or_else(|| BuildError::missing_field("special_ad_category"))?,
            starts_at: self.starts_at,
        })
    }
}
