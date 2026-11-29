pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct NewConnectLink {
    /// The id of a channel to reconnect, as `channels.list` answers it, instead of connecting a new account: only a sign-in to the channel's own account goes through.
    #[serde(rename = "channelId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// The way in, on the platforms that have several: for Instagram, Instagram Login or Facebook Login; for LinkedIn, the member's profile or the company pages they manage. Left out, the server's first. With several platforms, it applies to the one it belongs to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection: Option<ChannelConnection>,
    /// How long the link works, in hours, from 1 to 720. 168 when left out.
    #[serde(rename = "expiresInHours")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_in_hours: Option<i64>,
    /// The language the hosted page opens in. Left out, the visitor's own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locale: Option<ConnectLinkLocale>,
    /// The platform the link connects. Give it or `platforms`, never both.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<Platform>,
    /// Several platforms the link connects, each once, in the order its page offers them. Give it or `platform`, never both; only one with `channelId`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platforms: Option<Vec<Platform>>,
    /// Where the hosted page sends people once done, 2048 characters at most. Its origin must be one the workspace's partner account registered.
    #[serde(rename = "returnUrl")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub return_url: Option<String>,
}

impl NewConnectLink {
    pub fn builder() -> NewConnectLinkBuilder {
        <NewConnectLinkBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewConnectLinkBuilder {
    channel_id: Option<String>,
    connection: Option<ChannelConnection>,
    expires_in_hours: Option<i64>,
    locale: Option<ConnectLinkLocale>,
    platform: Option<Platform>,
    platforms: Option<Vec<Platform>>,
    return_url: Option<String>,
}

impl NewConnectLinkBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn connection(mut self, value: ChannelConnection) -> Self {
        self.connection = Some(value);
        self
    }

    pub fn expires_in_hours(mut self, value: i64) -> Self {
        self.expires_in_hours = Some(value);
        self
    }

    pub fn locale(mut self, value: ConnectLinkLocale) -> Self {
        self.locale = Some(value);
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn platforms(mut self, value: Vec<Platform>) -> Self {
        self.platforms = Some(value);
        self
    }

    pub fn return_url(mut self, value: impl Into<String>) -> Self {
        self.return_url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`NewConnectLink`].
    pub fn build(self) -> Result<NewConnectLink, BuildError> {
        Ok(NewConnectLink {
            channel_id: self.channel_id,
            connection: self.connection,
            expires_in_hours: self.expires_in_hours,
            locale: self.locale,
            platform: self.platform,
            platforms: self.platforms,
            return_url: self.return_url,
        })
    }
}
