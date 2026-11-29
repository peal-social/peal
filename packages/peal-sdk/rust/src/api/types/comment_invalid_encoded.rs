pub use crate::prelude::*;

/// The comment cannot be kept as it was sent. `problem` names what is wrong with it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CommentInvalidEncoded {
    /// The kind of object, always `CommentInvalid`.
    #[serde(rename = "_tag")]
    pub tag: CommentInvalidEncodedTag,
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
    /// What is wrong with the comment.
    pub problem: CommentProblem,
}

impl CommentInvalidEncoded {
    pub fn builder() -> CommentInvalidEncodedBuilder {
        <CommentInvalidEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CommentInvalidEncodedBuilder {
    tag: Option<CommentInvalidEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    problem: Option<CommentProblem>,
}

impl CommentInvalidEncodedBuilder {
    pub fn tag(mut self, value: CommentInvalidEncodedTag) -> Self {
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

    pub fn problem(mut self, value: CommentProblem) -> Self {
        self.problem = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CommentInvalidEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](CommentInvalidEncodedBuilder::tag)
    /// - [`problem`](CommentInvalidEncodedBuilder::problem)
    pub fn build(self) -> Result<CommentInvalidEncoded, BuildError> {
        Ok(CommentInvalidEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            problem: self
                .problem
                .ok_or_else(|| BuildError::missing_field("problem"))?,
        })
    }
}
