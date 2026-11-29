pub use crate::prelude::*;

/// The channel cannot post now: it is turned off (`disabled`), or its account must be reconnected (`reconnect`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ChannelCannotPostEncoded {
    /// The kind of object, always `ChannelCannotPost`.
    #[serde(rename = "_tag")]
    pub tag: ChannelCannotPostEncodedTag,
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
    /// `disabled`: the channel is turned off. `reconnect`: its account must be connected again.
    pub reason: ChannelCannotPostEncodedReason,
}

impl ChannelCannotPostEncoded {
    pub fn builder() -> ChannelCannotPostEncodedBuilder {
        <ChannelCannotPostEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelCannotPostEncodedBuilder {
    tag: Option<ChannelCannotPostEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<ChannelCannotPostEncodedReason>,
}

impl ChannelCannotPostEncodedBuilder {
    pub fn tag(mut self, value: ChannelCannotPostEncodedTag) -> Self {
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

    pub fn reason(mut self, value: ChannelCannotPostEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ChannelCannotPostEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ChannelCannotPostEncodedBuilder::tag)
    /// - [`reason`](ChannelCannotPostEncodedBuilder::reason)
    pub fn build(self) -> Result<ChannelCannotPostEncoded, BuildError> {
        Ok(ChannelCannotPostEncoded {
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
