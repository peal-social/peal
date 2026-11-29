pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ConnectSiteWithKey {
    /// The key the member made for Peal: a DEV API key, or a Hashnode personal access token. 200 characters at most. Peal keeps it encrypted and never shows it again.
    #[serde(rename = "apiKey")]
    #[serde(default)]
    pub api_key: String,
    /// The publishing platform: `devto` or `hashnode`.
    pub platform: KeySitePlatform,
    /// Hashnode: the address of the publication to publish to, such as blog.example.com. Left out, the only publication the token's member has.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publication: Option<String>,
}

impl ConnectSiteWithKey {
    pub fn builder() -> ConnectSiteWithKeyBuilder {
        <ConnectSiteWithKeyBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ConnectSiteWithKeyBuilder {
    api_key: Option<String>,
    platform: Option<KeySitePlatform>,
    publication: Option<String>,
}

impl ConnectSiteWithKeyBuilder {
    pub fn api_key(mut self, value: impl Into<String>) -> Self {
        self.api_key = Some(value.into());
        self
    }

    pub fn platform(mut self, value: KeySitePlatform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn publication(mut self, value: impl Into<String>) -> Self {
        self.publication = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ConnectSiteWithKey`].
    /// This method will fail if any of the following fields are not set:
    /// - [`api_key`](ConnectSiteWithKeyBuilder::api_key)
    /// - [`platform`](ConnectSiteWithKeyBuilder::platform)
    pub fn build(self) -> Result<ConnectSiteWithKey, BuildError> {
        Ok(ConnectSiteWithKey {
            api_key: self
                .api_key
                .ok_or_else(|| BuildError::missing_field("api_key"))?,
            platform: self
                .platform
                .ok_or_else(|| BuildError::missing_field("platform"))?,
            publication: self.publication,
        })
    }
}
