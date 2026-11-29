pub use crate::prelude::*;

/// The billing account a workspace is on: who pays for it, a person or a partner, across every workspace of the account, which share one plan and count their channels together. The billing workspace holds the subscription.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct BillingAccount {
    /// The id of the workspace that bills the account, where its plan is ordered.
    #[serde(rename = "billingWorkspaceId")]
    #[serde(default)]
    pub billing_workspace_id: String,
    /// The billing workspace's name, for a member of it. Null for anyone else.
    #[serde(rename = "billingWorkspaceName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub billing_workspace_name: Option<String>,
    /// The billing account's id.
    #[serde(default)]
    pub id: String,
    /// The account's other workspaces that the reader is a member of.
    #[serde(rename = "otherWorkspaces")]
    #[serde(default)]
    pub other_workspaces: Vec<AccountWorkspace>,
    /// Whether the account is a partner's: its home workspace and the workspaces it owns.
    #[serde(default)]
    pub partner: bool,
    /// Whether the reader pays for the account.
    #[serde(default)]
    pub payer: bool,
    /// The open offer to hand this workspace to another payer, shown to the payer and to the owner it is offered to. Null otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transfer: Option<BillingTransfer>,
    /// How many workspaces the account holds, this one included.
    #[serde(default)]
    pub workspaces: i64,
}

impl BillingAccount {
    pub fn builder() -> BillingAccountBuilder {
        <BillingAccountBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BillingAccountBuilder {
    billing_workspace_id: Option<String>,
    billing_workspace_name: Option<String>,
    id: Option<String>,
    other_workspaces: Option<Vec<AccountWorkspace>>,
    partner: Option<bool>,
    payer: Option<bool>,
    transfer: Option<BillingTransfer>,
    workspaces: Option<i64>,
}

impl BillingAccountBuilder {
    pub fn billing_workspace_id(mut self, value: impl Into<String>) -> Self {
        self.billing_workspace_id = Some(value.into());
        self
    }

    pub fn billing_workspace_name(mut self, value: impl Into<String>) -> Self {
        self.billing_workspace_name = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn other_workspaces(mut self, value: Vec<AccountWorkspace>) -> Self {
        self.other_workspaces = Some(value);
        self
    }

    pub fn partner(mut self, value: bool) -> Self {
        self.partner = Some(value);
        self
    }

    pub fn payer(mut self, value: bool) -> Self {
        self.payer = Some(value);
        self
    }

    pub fn transfer(mut self, value: BillingTransfer) -> Self {
        self.transfer = Some(value);
        self
    }

    pub fn workspaces(mut self, value: i64) -> Self {
        self.workspaces = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`BillingAccount`].
    /// This method will fail if any of the following fields are not set:
    /// - [`billing_workspace_id`](BillingAccountBuilder::billing_workspace_id)
    /// - [`id`](BillingAccountBuilder::id)
    /// - [`other_workspaces`](BillingAccountBuilder::other_workspaces)
    /// - [`partner`](BillingAccountBuilder::partner)
    /// - [`payer`](BillingAccountBuilder::payer)
    /// - [`workspaces`](BillingAccountBuilder::workspaces)
    pub fn build(self) -> Result<BillingAccount, BuildError> {
        Ok(BillingAccount {
            billing_workspace_id: self
                .billing_workspace_id
                .ok_or_else(|| BuildError::missing_field("billing_workspace_id"))?,
            billing_workspace_name: self.billing_workspace_name,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            other_workspaces: self
                .other_workspaces
                .ok_or_else(|| BuildError::missing_field("other_workspaces"))?,
            partner: self
                .partner
                .ok_or_else(|| BuildError::missing_field("partner"))?,
            payer: self
                .payer
                .ok_or_else(|| BuildError::missing_field("payer"))?,
            transfer: self.transfer,
            workspaces: self
                .workspaces
                .ok_or_else(|| BuildError::missing_field("workspaces"))?,
        })
    }
}
