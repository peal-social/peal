pub use crate::prelude::*;

/// Someone who belongs to the workspace, with their role there.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct WorkspaceMember {
    /// What removing the member or changing their role would revoke of the API keys they made. Only a reader who may manage members (member:update) gets it.
    #[serde(rename = "apiKeysAtStake")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_keys_at_stake: Option<ApiKeysAtStake>,
    /// The member's email address.
    #[serde(default)]
    pub email: String,
    /// When the member joined the workspace, in UTC (ISO 8601).
    #[serde(rename = "joinedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub joined_at: DateTime<FixedOffset>,
    /// The member's name.
    #[serde(default)]
    pub name: String,
    /// The member's role in the workspace: `owner`, `admin`, `editor`, `contributor` or `viewer`.
    #[serde(default)]
    pub role: String,
    /// Whether the member's account has two-step verification on. Only a reader who may manage members (member:update) gets it.
    #[serde(rename = "twoStepEnabled")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub two_step_enabled: Option<bool>,
    /// The id of the member's user account.
    #[serde(rename = "userId")]
    #[serde(default)]
    pub user_id: String,
}

impl WorkspaceMember {
    pub fn builder() -> WorkspaceMemberBuilder {
        <WorkspaceMemberBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct WorkspaceMemberBuilder {
    api_keys_at_stake: Option<ApiKeysAtStake>,
    email: Option<String>,
    joined_at: Option<DateTime<FixedOffset>>,
    name: Option<String>,
    role: Option<String>,
    two_step_enabled: Option<bool>,
    user_id: Option<String>,
}

impl WorkspaceMemberBuilder {
    pub fn api_keys_at_stake(mut self, value: ApiKeysAtStake) -> Self {
        self.api_keys_at_stake = Some(value);
        self
    }

    pub fn email(mut self, value: impl Into<String>) -> Self {
        self.email = Some(value.into());
        self
    }

    pub fn joined_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.joined_at = Some(value);
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn role(mut self, value: impl Into<String>) -> Self {
        self.role = Some(value.into());
        self
    }

    pub fn two_step_enabled(mut self, value: bool) -> Self {
        self.two_step_enabled = Some(value);
        self
    }

    pub fn user_id(mut self, value: impl Into<String>) -> Self {
        self.user_id = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`WorkspaceMember`].
    /// This method will fail if any of the following fields are not set:
    /// - [`email`](WorkspaceMemberBuilder::email)
    /// - [`joined_at`](WorkspaceMemberBuilder::joined_at)
    /// - [`name`](WorkspaceMemberBuilder::name)
    /// - [`role`](WorkspaceMemberBuilder::role)
    /// - [`user_id`](WorkspaceMemberBuilder::user_id)
    pub fn build(self) -> Result<WorkspaceMember, BuildError> {
        Ok(WorkspaceMember {
            api_keys_at_stake: self.api_keys_at_stake,
            email: self
                .email
                .ok_or_else(|| BuildError::missing_field("email"))?,
            joined_at: self
                .joined_at
                .ok_or_else(|| BuildError::missing_field("joined_at"))?,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            role: self.role.ok_or_else(|| BuildError::missing_field("role"))?,
            two_step_enabled: self.two_step_enabled,
            user_id: self
                .user_id
                .ok_or_else(|| BuildError::missing_field("user_id"))?,
        })
    }
}
