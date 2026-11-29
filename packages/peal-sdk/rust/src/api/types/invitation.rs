pub use crate::prelude::*;

/// An invitation to join the workspace, still waiting for an answer.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct Invitation {
    /// When the invitation was sent, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The address the invitation was sent to.
    #[serde(default)]
    pub email: String,
    /// When the invitation's link stops working, in UTC (ISO 8601). An invitation past it stays pending until it is sent again or revoked.
    #[serde(rename = "expiresAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub expires_at: DateTime<FixedOffset>,
    /// The invitation's id.
    #[serde(default)]
    pub id: String,
    /// The user id of the member who sent the invitation.
    #[serde(rename = "inviterId")]
    #[serde(default)]
    pub inviter_id: String,
    /// The role the invitee gets on joining: `owner`, `admin`, `editor`, `contributor` or `viewer`.
    #[serde(default)]
    pub role: String,
}

impl Invitation {
    pub fn builder() -> InvitationBuilder {
        <InvitationBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InvitationBuilder {
    created_at: Option<DateTime<FixedOffset>>,
    email: Option<String>,
    expires_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    inviter_id: Option<String>,
    role: Option<String>,
}

impl InvitationBuilder {
    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn email(mut self, value: impl Into<String>) -> Self {
        self.email = Some(value.into());
        self
    }

    pub fn expires_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.expires_at = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn inviter_id(mut self, value: impl Into<String>) -> Self {
        self.inviter_id = Some(value.into());
        self
    }

    pub fn role(mut self, value: impl Into<String>) -> Self {
        self.role = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`Invitation`].
    /// This method will fail if any of the following fields are not set:
    /// - [`created_at`](InvitationBuilder::created_at)
    /// - [`email`](InvitationBuilder::email)
    /// - [`expires_at`](InvitationBuilder::expires_at)
    /// - [`id`](InvitationBuilder::id)
    /// - [`inviter_id`](InvitationBuilder::inviter_id)
    /// - [`role`](InvitationBuilder::role)
    pub fn build(self) -> Result<Invitation, BuildError> {
        Ok(Invitation {
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            email: self
                .email
                .ok_or_else(|| BuildError::missing_field("email"))?,
            expires_at: self
                .expires_at
                .ok_or_else(|| BuildError::missing_field("expires_at"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            inviter_id: self
                .inviter_id
                .ok_or_else(|| BuildError::missing_field("inviter_id"))?,
            role: self.role.ok_or_else(|| BuildError::missing_field("role"))?,
        })
    }
}
