pub use crate::prelude::*;

/// Posts or articles that are scheduled or publishing show the media, so it may not be deleted: `postIds` lists the posts, `articleIds` the articles. Take them back to draft, remove the media and schedule them again, or wait until they have gone out.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct MediaInUseEncoded {
    /// The kind of object, always `MediaInUse`.
    #[serde(rename = "_tag")]
    pub tag: MediaInUseEncodedTag,
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    #[serde(rename = "requestId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The ids of the posts scheduled or publishing that show the media.
    #[serde(rename = "postIds")]
    #[serde(default)]
    pub post_ids: Vec<String>,
    /// The ids of the articles scheduled or publishing that show the media.
    #[serde(rename = "articleIds")]
    #[serde(default)]
    pub article_ids: Vec<String>,
}

impl MediaInUseEncoded {
    pub fn builder() -> MediaInUseEncodedBuilder {
        <MediaInUseEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MediaInUseEncodedBuilder {
    tag: Option<MediaInUseEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    post_ids: Option<Vec<String>>,
    article_ids: Option<Vec<String>>,
}

impl MediaInUseEncodedBuilder {
    pub fn tag(mut self, value: MediaInUseEncodedTag) -> Self {
        self.tag = Some(value);
        self
    }

    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn message(mut self, value: impl Into<String>) -> Self {
        self.message = Some(value.into());
        self
    }

    pub fn request_id(mut self, value: impl Into<String>) -> Self {
        self.request_id = Some(value.into());
        self
    }

    pub fn post_ids(mut self, value: Vec<String>) -> Self {
        self.post_ids = Some(value);
        self
    }

    pub fn article_ids(mut self, value: Vec<String>) -> Self {
        self.article_ids = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`MediaInUseEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](MediaInUseEncodedBuilder::tag)
    /// - [`post_ids`](MediaInUseEncodedBuilder::post_ids)
    /// - [`article_ids`](MediaInUseEncodedBuilder::article_ids)
    pub fn build(self) -> Result<MediaInUseEncoded, BuildError> {
        Ok(MediaInUseEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            post_ids: self
                .post_ids
                .ok_or_else(|| BuildError::missing_field("post_ids"))?,
            article_ids: self
                .article_ids
                .ok_or_else(|| BuildError::missing_field("article_ids"))?,
        })
    }
}
