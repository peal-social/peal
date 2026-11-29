pub use crate::prelude::*;

/// The article's state does not allow this; `state` is the one it has.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ArticleStateConflictEncoded {
    /// The kind of object, always `ArticleStateConflict`.
    #[serde(rename = "_tag")]
    pub tag: ArticleStateConflictEncodedTag,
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
    /// The state the article is in.
    pub state: ArticleStateName,
}

impl ArticleStateConflictEncoded {
    pub fn builder() -> ArticleStateConflictEncodedBuilder {
        <ArticleStateConflictEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ArticleStateConflictEncodedBuilder {
    tag: Option<ArticleStateConflictEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    state: Option<ArticleStateName>,
}

impl ArticleStateConflictEncodedBuilder {
    pub fn tag(mut self, value: ArticleStateConflictEncodedTag) -> Self {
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

    pub fn state(mut self, value: ArticleStateName) -> Self {
        self.state = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ArticleStateConflictEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ArticleStateConflictEncodedBuilder::tag)
    /// - [`state`](ArticleStateConflictEncodedBuilder::state)
    pub fn build(self) -> Result<ArticleStateConflictEncoded, BuildError> {
        Ok(ArticleStateConflictEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            state: self
                .state
                .ok_or_else(|| BuildError::missing_field("state"))?,
        })
    }
}
