pub use crate::prelude::*;

/// An ad account connected to the workspace, with what Peal last read of it and whether it may spend through Peal. Its amounts are in its currency's minor units.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AdAccount {
    /// Whether Peal's reads of the account work through its sign-in.
    pub access: AdAccess,
    /// What the account spent against its own spending cap, in its currency's minor units, as last read; null where the network gives none (Google Ads).
    #[serde(rename = "amountSpent")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_spent: Option<i64>,
    /// What Peal reads and does on the account, as its network allows. Older servers leave it out: they knew only Meta, which allows all of it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<AdAccountCapabilities>,
    /// When the account was connected to the workspace, in UTC (ISO 8601).
    #[serde(rename = "connectedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub connected_at: DateTime<FixedOffset>,
    /// The id of the sign-in the account is read through, as `listConnections` answers it.
    #[serde(rename = "connectionId")]
    #[serde(default)]
    pub connection_id: String,
    /// The account's currency, an ISO 4217 code in capitals. Every amount of the account is in it.
    #[serde(default)]
    pub currency: String,
    /// The account's id at its network.
    #[serde(rename = "externalId")]
    #[serde(default)]
    pub external_id: String,
    /// The ad account's id in Peal.
    #[serde(default)]
    pub id: String,
    /// How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.
    #[serde(rename = "minorUnitDigits")]
    #[serde(default)]
    #[serde(with = "crate::core::number_serializers")]
    pub minor_unit_digits: f64,
    /// The most the account's boosts made through Peal may commit in one calendar month of its time zone, in its currency's minor units; null while spending is off.
    #[serde(rename = "monthlyCeiling")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub monthly_ceiling: Option<i64>,
    /// The account's name at its network.
    #[serde(default)]
    pub name: String,
    /// The account's ad network.
    pub network: AdNetwork,
    /// On a server that bills, once the billing account used the managed ads its month allows: until when the account's new ads are not tracked, the first of next month in UTC (ISO 8601). Their numbers are not read; ads already counted, and those of boosts made through Peal, keep updating. Null while new ads are tracked. Older servers leave it out.
    #[serde(rename = "newAdsUntrackedUntil")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_ads_untracked_until: Option<DateTime<FixedOffset>>,
    /// On Google Ads, the id of the manager account the account is read through, in digits; null when it is reached directly, and on Meta. Older servers leave it out.
    #[serde(rename = "reachedThrough")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reached_through: Option<String>,
    /// The account's own spending cap at its network, in its currency's minor units; null when it has none.
    #[serde(rename = "spendCap")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spend_cap: Option<i64>,
    /// Whether an owner allowed the account to spend through Peal (`setSpending`).
    #[serde(rename = "spendingEnabled")]
    #[serde(default)]
    pub spending_enabled: bool,
    /// Where the account stands at its network.
    pub status: AdAccountStatus,
    /// When the account's campaigns and numbers were last read whole, in UTC (ISO 8601): every hour on Meta, every six hours on Google Ads. Null until the first whole read.
    #[serde(rename = "syncedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub synced_at: Option<DateTime<FixedOffset>>,
    /// The account's time zone, an IANA name such as Europe/Paris. Its calendar days, weeks and months run in it.
    #[serde(rename = "timeZone")]
    #[serde(default)]
    pub time_zone: String,
    /// Since when no way reaches the account at its network, in UTC (ISO 8601): the manager it was read through no longer holds it, and the sign-in reaches it no other way. Its reads are put off, and what was read of it is kept. Null while it is read. Older servers leave it out.
    #[serde(rename = "unreachableSince")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unreachable_since: Option<DateTime<FixedOffset>>,
}

impl AdAccount {
    pub fn builder() -> AdAccountBuilder {
        <AdAccountBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AdAccountBuilder {
    access: Option<AdAccess>,
    amount_spent: Option<i64>,
    capabilities: Option<AdAccountCapabilities>,
    connected_at: Option<DateTime<FixedOffset>>,
    connection_id: Option<String>,
    currency: Option<String>,
    external_id: Option<String>,
    id: Option<String>,
    minor_unit_digits: Option<f64>,
    monthly_ceiling: Option<i64>,
    name: Option<String>,
    network: Option<AdNetwork>,
    new_ads_untracked_until: Option<DateTime<FixedOffset>>,
    reached_through: Option<String>,
    spend_cap: Option<i64>,
    spending_enabled: Option<bool>,
    status: Option<AdAccountStatus>,
    synced_at: Option<DateTime<FixedOffset>>,
    time_zone: Option<String>,
    unreachable_since: Option<DateTime<FixedOffset>>,
}

impl AdAccountBuilder {
    pub fn access(mut self, value: AdAccess) -> Self {
        self.access = Some(value);
        self
    }

    pub fn amount_spent(mut self, value: i64) -> Self {
        self.amount_spent = Some(value);
        self
    }

    pub fn capabilities(mut self, value: AdAccountCapabilities) -> Self {
        self.capabilities = Some(value);
        self
    }

    pub fn connected_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.connected_at = Some(value);
        self
    }

    pub fn connection_id(mut self, value: impl Into<String>) -> Self {
        self.connection_id = Some(value.into());
        self
    }

    pub fn currency(mut self, value: impl Into<String>) -> Self {
        self.currency = Some(value.into());
        self
    }

    pub fn external_id(mut self, value: impl Into<String>) -> Self {
        self.external_id = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn minor_unit_digits(mut self, value: f64) -> Self {
        self.minor_unit_digits = Some(value);
        self
    }

    pub fn monthly_ceiling(mut self, value: i64) -> Self {
        self.monthly_ceiling = Some(value);
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn network(mut self, value: AdNetwork) -> Self {
        self.network = Some(value);
        self
    }

    pub fn new_ads_untracked_until(mut self, value: DateTime<FixedOffset>) -> Self {
        self.new_ads_untracked_until = Some(value);
        self
    }

    pub fn reached_through(mut self, value: impl Into<String>) -> Self {
        self.reached_through = Some(value.into());
        self
    }

    pub fn spend_cap(mut self, value: i64) -> Self {
        self.spend_cap = Some(value);
        self
    }

    pub fn spending_enabled(mut self, value: bool) -> Self {
        self.spending_enabled = Some(value);
        self
    }

    pub fn status(mut self, value: AdAccountStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn synced_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.synced_at = Some(value);
        self
    }

    pub fn time_zone(mut self, value: impl Into<String>) -> Self {
        self.time_zone = Some(value.into());
        self
    }

    pub fn unreachable_since(mut self, value: DateTime<FixedOffset>) -> Self {
        self.unreachable_since = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AdAccount`].
    /// This method will fail if any of the following fields are not set:
    /// - [`access`](AdAccountBuilder::access)
    /// - [`connected_at`](AdAccountBuilder::connected_at)
    /// - [`connection_id`](AdAccountBuilder::connection_id)
    /// - [`currency`](AdAccountBuilder::currency)
    /// - [`external_id`](AdAccountBuilder::external_id)
    /// - [`id`](AdAccountBuilder::id)
    /// - [`minor_unit_digits`](AdAccountBuilder::minor_unit_digits)
    /// - [`name`](AdAccountBuilder::name)
    /// - [`network`](AdAccountBuilder::network)
    /// - [`spending_enabled`](AdAccountBuilder::spending_enabled)
    /// - [`status`](AdAccountBuilder::status)
    /// - [`time_zone`](AdAccountBuilder::time_zone)
    pub fn build(self) -> Result<AdAccount, BuildError> {
        Ok(AdAccount {
            access: self
                .access
                .ok_or_else(|| BuildError::missing_field("access"))?,
            amount_spent: self.amount_spent,
            capabilities: self.capabilities,
            connected_at: self
                .connected_at
                .ok_or_else(|| BuildError::missing_field("connected_at"))?,
            connection_id: self
                .connection_id
                .ok_or_else(|| BuildError::missing_field("connection_id"))?,
            currency: self
                .currency
                .ok_or_else(|| BuildError::missing_field("currency"))?,
            external_id: self
                .external_id
                .ok_or_else(|| BuildError::missing_field("external_id"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            minor_unit_digits: self
                .minor_unit_digits
                .ok_or_else(|| BuildError::missing_field("minor_unit_digits"))?,
            monthly_ceiling: self.monthly_ceiling,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            network: self
                .network
                .ok_or_else(|| BuildError::missing_field("network"))?,
            new_ads_untracked_until: self.new_ads_untracked_until,
            reached_through: self.reached_through,
            spend_cap: self.spend_cap,
            spending_enabled: self
                .spending_enabled
                .ok_or_else(|| BuildError::missing_field("spending_enabled"))?,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            synced_at: self.synced_at,
            time_zone: self
                .time_zone
                .ok_or_else(|| BuildError::missing_field("time_zone"))?,
            unreachable_since: self.unreachable_since,
        })
    }
}
