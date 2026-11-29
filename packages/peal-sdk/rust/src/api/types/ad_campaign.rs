pub use crate::prelude::*;

/// A campaign of an ad account as last read from its network, made through Peal or not, with what it did over the report's days.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct AdCampaign {
    /// The campaign's budget for each day, in the account's currency's minor units; null when the campaign has no daily budget of its own.
    #[serde(rename = "dailyBudget")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub daily_budget: Option<i64>,
    /// When the campaign ends, in UTC (ISO 8601); null when it has no end.
    #[serde(rename = "endsAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub ends_at: Option<DateTime<FixedOffset>>,
    /// The campaign's id at its network, which `listAds` takes as `campaignId`.
    #[serde(rename = "externalId")]
    #[serde(default)]
    pub external_id: String,
    /// The network's own word for the campaign's kind, where it gives one (Google Ads' channel: `SEARCH`, `PERFORMANCE_MAX`); null on Meta, whose `objective` says it. Older servers leave it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// The campaign's name at its network.
    #[serde(default)]
    pub name: String,
    /// What the campaign is for.
    pub objective: CampaignObjective,
    /// The campaign's status, as its network writes it.
    #[serde(rename = "rawStatus")]
    #[serde(default)]
    pub raw_status: String,
    /// When the campaign starts, in UTC (ISO 8601); null when the network gave no start.
    #[serde(rename = "startsAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub starts_at: Option<DateTime<FixedOffset>>,
    /// Whether the campaign runs, in Peal's words.
    pub status: AdObjectStatus,
    /// When Peal last read the campaign, in UTC (ISO 8601).
    #[serde(rename = "syncedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub synced_at: DateTime<FixedOffset>,
    /// The campaign's budget for its whole run, in the account's currency's minor units; null when the campaign has no total budget of its own.
    #[serde(rename = "totalBudget")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_budget: Option<i64>,
    /// What the campaign did over the report's days.
    #[serde(default)]
    pub totals: PaidTotals,
}

impl AdCampaign {
    pub fn builder() -> AdCampaignBuilder {
        <AdCampaignBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdCampaignBuilder {
    daily_budget: Option<i64>,
    ends_at: Option<DateTime<FixedOffset>>,
    external_id: Option<String>,
    kind: Option<String>,
    name: Option<String>,
    objective: Option<CampaignObjective>,
    raw_status: Option<String>,
    starts_at: Option<DateTime<FixedOffset>>,
    status: Option<AdObjectStatus>,
    synced_at: Option<DateTime<FixedOffset>>,
    total_budget: Option<i64>,
    totals: Option<PaidTotals>,
}

impl AdCampaignBuilder {
    pub fn daily_budget(mut self, value: i64) -> Self {
        self.daily_budget = Some(value);
        self
    }

    pub fn ends_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.ends_at = Some(value);
        self
    }

    pub fn external_id(mut self, value: impl Into<String>) -> Self {
        self.external_id = Some(value.into());
        self
    }

    pub fn kind(mut self, value: impl Into<String>) -> Self {
        self.kind = Some(value.into());
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn objective(mut self, value: CampaignObjective) -> Self {
        self.objective = Some(value);
        self
    }

    pub fn raw_status(mut self, value: impl Into<String>) -> Self {
        self.raw_status = Some(value.into());
        self
    }

    pub fn starts_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.starts_at = Some(value);
        self
    }

    pub fn status(mut self, value: AdObjectStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn synced_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.synced_at = Some(value);
        self
    }

    pub fn total_budget(mut self, value: i64) -> Self {
        self.total_budget = Some(value);
        self
    }

    pub fn totals(mut self, value: PaidTotals) -> Self {
        self.totals = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdCampaign`].
    /// This method will fail if any of the following fields are not set:
    /// - [`external_id`](AdCampaignBuilder::external_id)
    /// - [`name`](AdCampaignBuilder::name)
    /// - [`objective`](AdCampaignBuilder::objective)
    /// - [`raw_status`](AdCampaignBuilder::raw_status)
    /// - [`status`](AdCampaignBuilder::status)
    /// - [`synced_at`](AdCampaignBuilder::synced_at)
    /// - [`totals`](AdCampaignBuilder::totals)
    pub fn build(self) -> Result<AdCampaign, BuildError> {
        Ok(AdCampaign {
            daily_budget: self.daily_budget,
            ends_at: self.ends_at,
            external_id: self
                .external_id
                .ok_or_else(|| BuildError::missing_field("external_id"))?,
            kind: self.kind,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            objective: self
                .objective
                .ok_or_else(|| BuildError::missing_field("objective"))?,
            raw_status: self
                .raw_status
                .ok_or_else(|| BuildError::missing_field("raw_status"))?,
            starts_at: self.starts_at,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            synced_at: self
                .synced_at
                .ok_or_else(|| BuildError::missing_field("synced_at"))?,
            total_budget: self.total_budget,
            totals: self
                .totals
                .ok_or_else(|| BuildError::missing_field("totals"))?,
        })
    }
}
