pub use crate::prelude::*;

/// A connect link just created, with the address that opens it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CreatedConnectLink {
    /// The link, as `channels.connectLinks.get` answers it.
    pub link: ConnectLink,
    /// The address to hand to the account's owner, shown this once: it holds the link's token, of which Peal keeps only a digest.
    #[serde(default)]
    pub url: String,
}

impl CreatedConnectLink {
    pub fn builder() -> CreatedConnectLinkBuilder {
        <CreatedConnectLinkBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CreatedConnectLinkBuilder {
    link: Option<ConnectLink>,
    url: Option<String>,
}

impl CreatedConnectLinkBuilder {
    pub fn link(mut self, value: ConnectLink) -> Self {
        self.link = Some(value);
        self
    }

    pub fn url(mut self, value: impl Into<String>) -> Self {
        self.url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`CreatedConnectLink`].
    /// This method will fail if any of the following fields are not set:
    /// - [`link`](CreatedConnectLinkBuilder::link)
    /// - [`url`](CreatedConnectLinkBuilder::url)
    pub fn build(self) -> Result<CreatedConnectLink, BuildError> {
        Ok(CreatedConnectLink {
            link: self.link.ok_or_else(|| BuildError::missing_field("link"))?,
            url: self.url.ok_or_else(|| BuildError::missing_field("url"))?,
        })
    }
}
