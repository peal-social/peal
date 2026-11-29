pub use crate::prelude::*;

/// The workspace already has a queue of this name, whatever its case. Nothing was changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct QueueNameTakenEncoded {
    /// The kind of object, always `QueueNameTaken`.
    #[serde(rename = "_tag")]
    pub tag: QueueNameTakenEncodedTag,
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
}

impl QueueNameTakenEncoded {
    pub fn builder() -> QueueNameTakenEncodedBuilder {
        <QueueNameTakenEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct QueueNameTakenEncodedBuilder {
    tag: Option<QueueNameTakenEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl QueueNameTakenEncodedBuilder {
    pub fn tag(mut self, value: QueueNameTakenEncodedTag) -> Self {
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

    /// Consumes the builder and constructs a [`QueueNameTakenEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](QueueNameTakenEncodedBuilder::tag)
    pub fn build(self) -> Result<QueueNameTakenEncoded, BuildError> {
        Ok(QueueNameTakenEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
