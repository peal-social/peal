pub use crate::prelude::*;

/// The provider chosen for videos does not make this aspect (`aspectNotOffered`), does not take this length or takes none (`durationNotOffered`), or takes no first frame (`imageNotOffered`); or `imageMediaId` names no ready image of the workspace's library (`imageNotFound`). What each provider takes is `peal-contract/ai-providers`' `video`. Nothing was asked or counted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct VideoRequestRejectedEncoded {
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
    /// `aspectNotOffered`: the provider does not make this aspect. `durationNotOffered`: it does not take this length, or takes none. `imageNotOffered`: it takes no first frame. `imageNotFound`: `imageMediaId` names no ready image of the workspace's library.
    pub reason: VideoRequestRejectedEncodedReason,
}

impl VideoRequestRejectedEncoded {
    pub fn builder() -> VideoRequestRejectedEncodedBuilder {
        <VideoRequestRejectedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct VideoRequestRejectedEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<VideoRequestRejectedEncodedReason>,
}

impl VideoRequestRejectedEncodedBuilder {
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

    pub fn reason(mut self, value: VideoRequestRejectedEncodedReason) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`VideoRequestRejectedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reason`](VideoRequestRejectedEncodedBuilder::reason)
    pub fn build(self) -> Result<VideoRequestRejectedEncoded, BuildError> {
        Ok(VideoRequestRejectedEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
        })
    }
}
