pub use crate::prelude::*;

/// The post's status does not allow this: only a draft is edited or given channels, and a post that finished or was cancelled stays as it is. `status` is the status it has.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct PostStatusConflictEncoded {
    /// The kind of object, always `PostStatusConflict`.
    #[serde(rename = "_tag")]
    pub tag: PostStatusConflictEncodedTag,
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
    /// The status the post has.
    pub status: PostStatus,
}

impl PostStatusConflictEncoded {
    pub fn builder() -> PostStatusConflictEncodedBuilder {
        <PostStatusConflictEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostStatusConflictEncodedBuilder {
    tag: Option<PostStatusConflictEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    status: Option<PostStatus>,
}

impl PostStatusConflictEncodedBuilder {
    pub fn tag(mut self, value: PostStatusConflictEncodedTag) -> Self {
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

    pub fn status(mut self, value: PostStatus) -> Self {
        self.status = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostStatusConflictEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](PostStatusConflictEncodedBuilder::tag)
    /// - [`status`](PostStatusConflictEncodedBuilder::status)
    pub fn build(self) -> Result<PostStatusConflictEncoded, BuildError> {
        Ok(PostStatusConflictEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
        })
    }
}
