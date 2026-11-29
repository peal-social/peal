pub use crate::prelude::*;

/// The workspace already imports two files at once (or has the assistant make two images at once, or has two uploaded files probed at once), or the server runs as many as it takes together: nothing was fetched, made, stored or counted, and an upload being completed stays uploaded for the next call to probe. Ask again in a moment, once one has finished.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct MediaImportBusyEncoded {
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

impl MediaImportBusyEncoded {
    pub fn builder() -> MediaImportBusyEncodedBuilder {
        <MediaImportBusyEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct MediaImportBusyEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
}

impl MediaImportBusyEncodedBuilder {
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

    /// Consumes the builder and constructs a [`MediaImportBusyEncoded`].
    pub fn build(self) -> Result<MediaImportBusyEncoded, BuildError> {
        Ok(MediaImportBusyEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
        })
    }
}
