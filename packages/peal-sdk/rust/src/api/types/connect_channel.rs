pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ConnectChannel {
    /// The way in, on the platforms that have several. On Instagram: Instagram Login, Facebook Login or Meta's Unified login. On LinkedIn: the member's profile or the pages they administer. Left out, the server's first way for the platform (`instagramConnections`, `linkedinConnections` in `channels.platforms`). Ignored on other platforms.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection: Option<ChannelConnection>,
    /// Bluesky: the account's handle, such as "harbour.bsky.social", its DID, or its server's address, so the sign-in page knows it. 256 characters at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
    /// Mastodon: the instance the account lives on, as "mastodon.example" or "https://mastodon.example". 256 characters at most.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance: Option<String>,
}

impl ConnectChannel {
    pub fn builder() -> ConnectChannelBuilder {
        <ConnectChannelBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ConnectChannelBuilder {
    connection: Option<ChannelConnection>,
    handle: Option<String>,
    instance: Option<String>,
}

impl ConnectChannelBuilder {
    pub fn connection(mut self, value: ChannelConnection) -> Self {
        self.connection = Some(value);
        self
    }

    pub fn handle(mut self, value: impl Into<String>) -> Self {
        self.handle = Some(value.into());
        self
    }

    pub fn instance(mut self, value: impl Into<String>) -> Self {
        self.instance = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ConnectChannel`].
    pub fn build(self) -> Result<ConnectChannel, BuildError> {
        Ok(ConnectChannel {
            connection: self.connection,
            handle: self.handle,
            instance: self.instance,
        })
    }
}
