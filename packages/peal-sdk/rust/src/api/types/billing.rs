pub use crate::prelude::*;

/// A workspace's billing. On a server that bills, a workspace is on the free tier (`free`, no payment method) or on per-account pricing (`payAsYouGo`: each account past the free ones and each use past its allowance billed monthly at the rate card's prices); a subscription to a plan priced by tiers of channels keeps its plan until it ends. A workspace whose billing account another of its workspaces bills shares that account's plan and reads its pool and limits, but none of its money or contract. `account.billingWorkspaceId` names the workspace that bills.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct Billing {
    /// The billing account the workspace is on, on a server that does not bill too. Older servers leave it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<BillingAccount>,
    /// The billing account's connected accounts this month, and their cost.
    #[serde(default)]
    pub accounts: BillingAccountsUsage,
    /// What the plan allows the billing account. Every allowance is null on a server that does not bill.
    #[serde(default)]
    pub allowances: PlanAllowances,
    /// The currency of the prices of the plans priced by tiers of channels. Per-account pricing is in US dollars.
    #[serde(default)]
    pub currency: String,
    /// Whether the server bills. When false, nothing is limited.
    #[serde(default)]
    pub enabled: bool,
    /// What the month so far costs, excluding tax, from the server's own counts and the rate card (the connected accounts and the meters). The invoice is the one that counts. Null on a server that does not bill, and for a workspace that does not bill its account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub estimate: Option<Money>,
    /// The billing account's meters this month, on a server that bills. Null elsewhere, where nothing is metered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meters: Option<Vec<BillingMeter>>,
    /// Whether the last payment of the billing account's per-account subscription failed: past due while Stripe retries (it still entitles), or unpaid once Stripe gave up (it no longer entitles). The payment method is updated in the customer portal. Told to the workspace that bills the account only, false elsewhere; older servers leave it out.
    #[serde(rename = "paymentFailed")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payment_failed: Option<bool>,
    /// Whether the billing account pays with a payment method: its per-account subscription is active or past due.
    #[serde(rename = "paymentMethod")]
    #[serde(default)]
    pub payment_method: bool,
    /// The workspace's plan. Null on a server that does not bill.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<Plan>,
    /// The plans a workspace can be on, from the smallest, with what each allows the billing account. Empty on a server that does not bill.
    #[serde(default)]
    pub plans: Vec<PlanOffer>,
    /// Per-account pricing's rates. Null on a server that does not bill.
    #[serde(rename = "rateCard")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate_card: Option<RateCard>,
    /// The subscription that buys the workspace its plan. Null without one, on a server that does not bill, and for a workspace that does not bill its account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscription: Option<BillingSubscription>,
    /// The trial the workspace could start. Null on a server that does not bill.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trial: Option<TrialOffer>,
    /// What the payment provider's next invoice of the subscription takes, tax included, when it can say. Null otherwise.
    #[serde(rename = "upcomingInvoice")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upcoming_invoice: Option<Money>,
    /// How much of each limit the workspace uses now.
    #[serde(default)]
    pub usage: Usage,
    /// The VAT rate, in percent, that prices are shown with first.
    #[serde(rename = "vatRate")]
    #[serde(default)]
    pub vat_rate: i64,
    /// Until when a consumer may withdraw from the subscription, in UTC (ISO 8601). Null otherwise.
    #[serde(rename = "withdrawableUntil")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub withdrawable_until: Option<DateTime<FixedOffset>>,
    /// The workspace's use of X's API, passed through at X's rates. Null on a server that does not bill, where X's reads are the operator's switch. Older servers leave it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<XUsage>,
}

impl Billing {
    pub fn builder() -> BillingBuilder {
        <BillingBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BillingBuilder {
    account: Option<BillingAccount>,
    accounts: Option<BillingAccountsUsage>,
    allowances: Option<PlanAllowances>,
    currency: Option<String>,
    enabled: Option<bool>,
    estimate: Option<Money>,
    meters: Option<Vec<BillingMeter>>,
    payment_failed: Option<bool>,
    payment_method: Option<bool>,
    plan: Option<Plan>,
    plans: Option<Vec<PlanOffer>>,
    rate_card: Option<RateCard>,
    subscription: Option<BillingSubscription>,
    trial: Option<TrialOffer>,
    upcoming_invoice: Option<Money>,
    usage: Option<Usage>,
    vat_rate: Option<i64>,
    withdrawable_until: Option<DateTime<FixedOffset>>,
    x: Option<XUsage>,
}

impl BillingBuilder {
    pub fn account(mut self, value: BillingAccount) -> Self {
        self.account = Some(value);
        self
    }

    pub fn accounts(mut self, value: BillingAccountsUsage) -> Self {
        self.accounts = Some(value);
        self
    }

    pub fn allowances(mut self, value: PlanAllowances) -> Self {
        self.allowances = Some(value);
        self
    }

    pub fn currency(mut self, value: impl Into<String>) -> Self {
        self.currency = Some(value.into());
        self
    }

    pub fn enabled(mut self, value: bool) -> Self {
        self.enabled = Some(value);
        self
    }

    pub fn estimate(mut self, value: Money) -> Self {
        self.estimate = Some(value);
        self
    }

    pub fn meters(mut self, value: Vec<BillingMeter>) -> Self {
        self.meters = Some(value);
        self
    }

    pub fn payment_failed(mut self, value: bool) -> Self {
        self.payment_failed = Some(value);
        self
    }

    pub fn payment_method(mut self, value: bool) -> Self {
        self.payment_method = Some(value);
        self
    }

    pub fn plan(mut self, value: Plan) -> Self {
        self.plan = Some(value);
        self
    }

    pub fn plans(mut self, value: Vec<PlanOffer>) -> Self {
        self.plans = Some(value);
        self
    }

    pub fn rate_card(mut self, value: RateCard) -> Self {
        self.rate_card = Some(value);
        self
    }

    pub fn subscription(mut self, value: BillingSubscription) -> Self {
        self.subscription = Some(value);
        self
    }

    pub fn trial(mut self, value: TrialOffer) -> Self {
        self.trial = Some(value);
        self
    }

    pub fn upcoming_invoice(mut self, value: Money) -> Self {
        self.upcoming_invoice = Some(value);
        self
    }

    pub fn usage(mut self, value: Usage) -> Self {
        self.usage = Some(value);
        self
    }

    pub fn vat_rate(mut self, value: i64) -> Self {
        self.vat_rate = Some(value);
        self
    }

    pub fn withdrawable_until(mut self, value: DateTime<FixedOffset>) -> Self {
        self.withdrawable_until = Some(value);
        self
    }

    pub fn x(mut self, value: XUsage) -> Self {
        self.x = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`Billing`].
    /// This method will fail if any of the following fields are not set:
    /// - [`accounts`](BillingBuilder::accounts)
    /// - [`allowances`](BillingBuilder::allowances)
    /// - [`currency`](BillingBuilder::currency)
    /// - [`enabled`](BillingBuilder::enabled)
    /// - [`payment_method`](BillingBuilder::payment_method)
    /// - [`plans`](BillingBuilder::plans)
    /// - [`usage`](BillingBuilder::usage)
    /// - [`vat_rate`](BillingBuilder::vat_rate)
    pub fn build(self) -> Result<Billing, BuildError> {
        Ok(Billing {
            account: self.account,
            accounts: self
                .accounts
                .ok_or_else(|| BuildError::missing_field("accounts"))?,
            allowances: self
                .allowances
                .ok_or_else(|| BuildError::missing_field("allowances"))?,
            currency: self
                .currency
                .ok_or_else(|| BuildError::missing_field("currency"))?,
            enabled: self
                .enabled
                .ok_or_else(|| BuildError::missing_field("enabled"))?,
            estimate: self.estimate,
            meters: self.meters,
            payment_failed: self.payment_failed,
            payment_method: self
                .payment_method
                .ok_or_else(|| BuildError::missing_field("payment_method"))?,
            plan: self.plan,
            plans: self
                .plans
                .ok_or_else(|| BuildError::missing_field("plans"))?,
            rate_card: self.rate_card,
            subscription: self.subscription,
            trial: self.trial,
            upcoming_invoice: self.upcoming_invoice,
            usage: self
                .usage
                .ok_or_else(|| BuildError::missing_field("usage"))?,
            vat_rate: self
                .vat_rate
                .ok_or_else(|| BuildError::missing_field("vat_rate"))?,
            withdrawable_until: self.withdrawable_until,
            x: self.x,
        })
    }
}
