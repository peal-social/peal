pub use crate::prelude::*;

/// The slide video cannot be composed as asked: a slide's image is not a ready image of the workspace's library (`imageNotFound`) or not a JPEG or a PNG (`imageNotSupported`), the voice-over is not a ready audio file whose length is known (`voiceoverNotFound`), the slides would last longer than a slide video may (`tooLong`), or, fitted to the voice-over, each slide would last more (`voiceoverTooLong`) or less (`voiceoverTooShort`) than a slide may. For an edit: it is not a Shotstack Edit Peal sends (`editInvalid`), a library file it names is not a ready file of the workspace (`mediaNotFound`) or not of a kind its asset takes (`mediaNotSupported`), it lasts too long (`editTooLong`), it has too many tracks or clips (`editTooLarge`), or it asks for an output Peal does not render (`outputNotSupported`). Nothing was asked or counted.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct SlideshowRequestRejectedEncoded {
    /// The kind of object, always `SlideshowRequestRejected`.
    #[serde(rename = "_tag")]
    pub tag: SlideshowRequestRejectedEncodedTag,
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
    /// Why it cannot be composed.
    pub reason: SlideshowRejection,
}

impl SlideshowRequestRejectedEncoded {
    pub fn builder() -> SlideshowRequestRejectedEncodedBuilder {
        <SlideshowRequestRejectedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct SlideshowRequestRejectedEncodedBuilder {
    tag: Option<SlideshowRequestRejectedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    reason: Option<SlideshowRejection>,
}

impl SlideshowRequestRejectedEncodedBuilder {
    pub fn tag(mut self, value: SlideshowRequestRejectedEncodedTag) -> Self {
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

    pub fn reason(mut self, value: SlideshowRejection) -> Self {
        self.reason = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`SlideshowRequestRejectedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](SlideshowRequestRejectedEncodedBuilder::tag)
    /// - [`reason`](SlideshowRequestRejectedEncodedBuilder::reason)
    pub fn build(self) -> Result<SlideshowRequestRejectedEncoded, BuildError> {
        Ok(SlideshowRequestRejectedEncoded {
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
