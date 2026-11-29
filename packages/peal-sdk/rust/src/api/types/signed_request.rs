pub use crate::prelude::*;

/// A request the client sends straight to the media store, with the file's bytes as its body. Send the headers exactly as given: the store checks them.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SignedRequest {
    /// The headers to send, by name. Send them exactly as given: the store checks them.
    #[serde(default)]
    pub headers: HashMap<String, String>,
    /// The HTTP method, always `PUT`.
    pub method: SignedRequestMethod,
    /// The signed address to send the bytes to. Keep it out of logs: anyone who holds it can upload.
    #[serde(default)]
    pub url: String,
}

impl SignedRequest {
    pub fn builder() -> SignedRequestBuilder {
        <SignedRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct SignedRequestBuilder {
    headers: Option<HashMap<String, String>>,
    method: Option<SignedRequestMethod>,
    url: Option<String>,
}

impl SignedRequestBuilder {
    pub fn headers(mut self, value: HashMap<String, String>) -> Self {
        self.headers = Some(value);
        self
    }

    pub fn method(mut self, value: SignedRequestMethod) -> Self {
        self.method = Some(value);
        self
    }

    pub fn url(mut self, value: impl Into<String>) -> Self {
        self.url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`SignedRequest`].
    /// This method will fail if any of the following fields are not set:
    /// - [`headers`](SignedRequestBuilder::headers)
    /// - [`method`](SignedRequestBuilder::method)
    /// - [`url`](SignedRequestBuilder::url)
    pub fn build(self) -> Result<SignedRequest, BuildError> {
        Ok(SignedRequest {
            headers: self
                .headers
                .ok_or_else(|| BuildError::missing_field("headers"))?,
            method: self
                .method
                .ok_or_else(|| BuildError::missing_field("method"))?,
            url: self.url.ok_or_else(|| BuildError::missing_field("url"))?,
        })
    }
}
