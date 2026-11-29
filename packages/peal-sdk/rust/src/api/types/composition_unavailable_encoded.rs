pub use crate::prelude::*;

/// The workspace composes no slide video: no service is chosen for it (`notSet`: connect Shotstack with `PUT .../assistant/providers/shotstack`, then choose it with `PUT .../assistant/models/composition`), or the chosen service's key can no longer be read (`keyUnreadable`: connect it again with its key). Nothing was asked or counted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct CompositionUnavailableEncoded {
    /// The kind of object, always `CompositionUnavailable`.
    #[serde(rename = "_tag")]
    pub tag: CompositionUnavailableEncodedTag,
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
    /// `notSet`: no service is chosen for slide videos. `keyUnreadable`: the chosen service's key can no longer be read; connect it again with its key.
    pub reason: CompositionUnavailableEncodedReason,
}

impl CompositionUnavailableEncoded {
    pub fn builder() -> CompositionUnavailableEncodedBuilder {
        <CompositionUnavailableEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CompositionUnavailableEncodedBuilder {
    tag: Option<CompositionUnavailableEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<CompositionUnavailableEncodedReason>,
}

impl CompositionUnavailableEncodedBuilder {
    pub fn tag(mut self, value: CompositionUnavailableEncodedTag) -> Self {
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

    pub fn reason(mut self, value: CompositionUnavailableEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CompositionUnavailableEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](CompositionUnavailableEncodedBuilder::tag)
    /// - [`reason`](CompositionUnavailableEncodedBuilder::reason)
    pub fn build(self) -> Result<CompositionUnavailableEncoded, BuildError> {
        Ok(CompositionUnavailableEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
