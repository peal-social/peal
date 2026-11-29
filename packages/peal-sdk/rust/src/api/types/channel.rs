pub use crate::prelude::*;

/// An account or a website connected to the workspace. Its tokens are never shown.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Channel {
    /// The address of the account's picture, as the platform serves it. Null when there is none.
    #[serde(rename = "avatarUrl")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    /// How an Instagram channel reaches its account (Instagram Login, a Facebook Page or Meta's Unified login), or what a LinkedIn channel posts as (a member's profile or a company page). Null on other platforms.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection: Option<ChannelConnection>,
    /// The account's name, when the platform shows one besides the handle. Null otherwise.
    #[serde(rename = "displayName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    /// The account's handle on its platform. For a WordPress site, its home page's address without the scheme.
    #[serde(default)]
    pub handle: String,
    /// The channel's id.
    #[serde(default)]
    pub id: String,
    /// The name the workspace gave the channel, shown in Peal beside the handle and sent to no platform. Null when it gave none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// What the channel connects to: a social network, whose channels take posts, or a website, whose channels take articles.
    pub platform: ChannelPlatform,
    /// Whether the channel posts.
    pub status: ChannelStatus,
    /// When the account's token stops working, in UTC (ISO 8601), for a token the platform does not let Peal renew: reconnect the account before then. Null when the token renews itself or never expires.
    #[serde(rename = "tokenExpiresAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub token_expires_at: Option<DateTime<FixedOffset>>,
}

impl Channel {
    pub fn builder() -> ChannelBuilder {
        <ChannelBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelBuilder {
    avatar_url: Option<String>,
    connection: Option<ChannelConnection>,
    display_name: Option<String>,
    handle: Option<String>,
    id: Option<String>,
    label: Option<String>,
    platform: Option<ChannelPlatform>,
    status: Option<ChannelStatus>,
    token_expires_at: Option<DateTime<FixedOffset>>,
}

impl ChannelBuilder {
    pub fn avatar_url(mut self, value: impl Into<String>) -> Self {
        self.avatar_url = Some(value.into());
        self
    }

    pub fn connection(mut self, value: ChannelConnection) -> Self {
        self.connection = Some(value);
        self
    }

    pub fn display_name(mut self, value: impl Into<String>) -> Self {
        self.display_name = Some(value.into());
        self
    }

    pub fn handle(mut self, value: impl Into<String>) -> Self {
        self.handle = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn label(mut self, value: impl Into<String>) -> Self {
        self.label = Some(value.into());
        self
    }

    pub fn platform(mut self, value: ChannelPlatform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn status(mut self, value: ChannelStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn token_expires_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.token_expires_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`Channel`].
    /// This method will fail if any of the following fields are not set:
    /// - [`handle`](ChannelBuilder::handle)
    /// - [`id`](ChannelBuilder::id)
    /// - [`platform`](ChannelBuilder::platform)
    /// - [`status`](ChannelBuilder::status)
    pub fn build(self) -> Result<Channel, BuildError> {
        Ok(Channel {
            avatar_url: self.avatar_url,
            connection: self.connection,
            display_name: self.display_name,
            handle: self
                .handle
                .ok_or_else(|| BuildError::missing_field("handle"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            label: self.label,
            platform: self
                .platform
                .ok_or_else(|| BuildError::missing_field("platform"))?,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            token_expires_at: self.token_expires_at,
        })
    }
}
