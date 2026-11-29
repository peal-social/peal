pub use crate::prelude::*;

/// A TikTok channel's creator, as the composer shows them.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TikTokAccount {
    /// Whether the creator can post now: `ready` with their settings, or `blocked` with the reason.
    pub posting: TikTokAccountPosting,
    /// Whether this server can post photos to TikTok, which TikTok takes only from an address verified for the server's app.
    #[serde(rename = "takesPhotos")]
    #[serde(default)]
    pub takes_photos: bool,
}

impl TikTokAccount {
    pub fn builder() -> TikTokAccountBuilder {
        <TikTokAccountBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TikTokAccountBuilder {
    posting: Option<TikTokAccountPosting>,
    takes_photos: Option<bool>,
}

impl TikTokAccountBuilder {
    pub fn posting(mut self, value: TikTokAccountPosting) -> Self {
        self.posting = Some(value);
        self
    }

    pub fn takes_photos(mut self, value: bool) -> Self {
        self.takes_photos = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`TikTokAccount`].
    /// This method will fail if any of the following fields are not set:
    /// - [`posting`](TikTokAccountBuilder::posting)
    /// - [`takes_photos`](TikTokAccountBuilder::takes_photos)
    pub fn build(self) -> Result<TikTokAccount, BuildError> {
        Ok(TikTokAccount {
            posting: self
                .posting
                .ok_or_else(|| BuildError::missing_field("posting"))?,
            takes_photos: self
                .takes_photos
                .ok_or_else(|| BuildError::missing_field("takes_photos"))?,
        })
    }
}
