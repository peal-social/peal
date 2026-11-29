pub use crate::prelude::*;

/// Where a workspace stands against its plan. A plan that shrinks under a workspace (its trial ends, its subscription is cancelled or left unpaid) deletes nothing, so the workspace can hold more than the plan allows.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct Standing {
    /// The billing account the workspace is on, whose workspaces count their channels together, on a server that bills. Left out on one that does not, and by older servers.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<BillingAccount>,
    /// Until when a workspace on the free tier that holds more accounts than it allows still schedules and publishes, in UTC (ISO 8601). It connects no more meanwhile, and must reduce or add a payment method by then; only the accounts it had connected before the grace started are graced. Null when no grace applies; older servers leave it out.
    #[serde(rename = "graceUntil")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grace_until: Option<DateTime<FixedOffset>>,
    /// Whether the workspace must come back within its plan before anything else: it holds more channels or members than the plan allows, and schedules and publishes nothing until it does. Media over the plan only refuses uploads.
    #[serde(rename = "mustReduce")]
    #[serde(default)]
    pub must_reduce: bool,
    /// What the workspace holds beyond its plan. Empty on a server that does not bill.
    #[serde(default)]
    pub over: Vec<Excess>,
    /// The workspace's plan. Null on a server that does not bill.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<Plan>,
    /// The plan that holds everything the workspace has, when it is over its own: `payAsYouGo`, with a payment method. Null within its plan, or when no plan holds that much.
    #[serde(rename = "planWithRoom")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_with_room: Option<PaidPlan>,
    /// The posts scheduled to go out this month (UTC). While `mustReduce`, each fails when due, with `planLimit` as its reason, and can be posted again once the workspace is within its plan.
    #[serde(rename = "scheduledPosts")]
    #[serde(default)]
    pub scheduled_posts: i64,
}

impl Standing {
    pub fn builder() -> StandingBuilder {
        <StandingBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct StandingBuilder {
    account: Option<BillingAccount>,
    grace_until: Option<DateTime<FixedOffset>>,
    must_reduce: Option<bool>,
    over: Option<Vec<Excess>>,
    plan: Option<Plan>,
    plan_with_room: Option<PaidPlan>,
    scheduled_posts: Option<i64>,
}

impl StandingBuilder {
    pub fn account(mut self, value: BillingAccount) -> Self {
        self.account = Some(value);
        self
    }

    pub fn grace_until(mut self, value: DateTime<FixedOffset>) -> Self {
        self.grace_until = Some(value);
        self
    }

    pub fn must_reduce(mut self, value: bool) -> Self {
        self.must_reduce = Some(value);
        self
    }

    pub fn over(mut self, value: Vec<Excess>) -> Self {
        self.over = Some(value);
        self
    }

    pub fn plan(mut self, value: Plan) -> Self {
        self.plan = Some(value);
        self
    }

    pub fn plan_with_room(mut self, value: PaidPlan) -> Self {
        self.plan_with_room = Some(value);
        self
    }

    pub fn scheduled_posts(mut self, value: i64) -> Self {
        self.scheduled_posts = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`Standing`].
    /// This method will fail if any of the following fields are not set:
    /// - [`must_reduce`](StandingBuilder::must_reduce)
    /// - [`over`](StandingBuilder::over)
    /// - [`scheduled_posts`](StandingBuilder::scheduled_posts)
    pub fn build(self) -> Result<Standing, BuildError> {
        Ok(Standing {
            account: self.account,
            grace_until: self.grace_until,
            must_reduce: self
                .must_reduce
                .ok_or_else(|| BuildError::missing_field("must_reduce"))?,
            over: self.over.ok_or_else(|| BuildError::missing_field("over"))?,
            plan: self.plan,
            plan_with_room: self.plan_with_room,
            scheduled_posts: self
                .scheduled_posts
                .ok_or_else(|| BuildError::missing_field("scheduled_posts"))?,
        })
    }
}
