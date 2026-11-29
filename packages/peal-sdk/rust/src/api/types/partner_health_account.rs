pub use crate::prelude::*;

/// The partner account as a whole: its workspaces share one plan and one channel count.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PartnerHealthAccount {
    /// Whether the partner's workspaces schedule and publish nothing, as they hold more channels together than the plan allows (with no customer yet, the home workspace's own standing). Null on a server that does not bill.
    #[serde(rename = "overPlan")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub over_plan: Option<bool>,
}

impl PartnerHealthAccount {
    pub fn builder() -> PartnerHealthAccountBuilder {
        <PartnerHealthAccountBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartnerHealthAccountBuilder {
    over_plan: Option<bool>,
}

impl PartnerHealthAccountBuilder {
    pub fn over_plan(mut self, value: bool) -> Self {
        self.over_plan = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PartnerHealthAccount`].
    pub fn build(self) -> Result<PartnerHealthAccount, BuildError> {
        Ok(PartnerHealthAccount {
            over_plan: self.over_plan,
        })
    }
}
