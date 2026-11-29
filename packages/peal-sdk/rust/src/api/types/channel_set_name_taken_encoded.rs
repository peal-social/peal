pub use crate::prelude::*;

/// The workspace already has a channel set of this name, whatever its case. Nothing was changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ChannelSetNameTakenEncoded {
    /// The kind of object, always `ChannelSetNameTaken`.
    #[serde(rename = "_tag")]
    pub tag: ChannelSetNameTakenEncodedTag,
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

impl ChannelSetNameTakenEncoded {
    pub fn builder() -> ChannelSetNameTakenEncodedBuilder {
        <ChannelSetNameTakenEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelSetNameTakenEncodedBuilder {
    tag: Option<ChannelSetNameTakenEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl ChannelSetNameTakenEncodedBuilder {
    pub fn tag(mut self, value: ChannelSetNameTakenEncodedTag) -> Self {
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

    /// Consumes the builder and constructs a [`ChannelSetNameTakenEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](ChannelSetNameTakenEncodedBuilder::tag)
    pub fn build(self) -> Result<ChannelSetNameTakenEncoded, BuildError> {
        Ok(ChannelSetNameTakenEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
