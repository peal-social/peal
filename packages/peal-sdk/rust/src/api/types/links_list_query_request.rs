pub use crate::prelude::*;

/// Query parameters for list
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct LinksListQueryRequest {
    /// Only the short links of this channel: its id.
    #[serde(rename = "channelId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// The `nextCursor` of the page before, for the next page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// The first UTC day to count clicks on, YYYY-MM-DD. The period is at most 92 days, both ends included; the 30 days that end today when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<CalendarDay>,
    /// How many links to answer, from 1 to 100. 50 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// Only the short links of this post: its id.
    #[serde(rename = "postId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    /// The last UTC day to count clicks on, YYYY-MM-DD, included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<CalendarDay>,
}

impl LinksListQueryRequest {
    pub fn builder() -> LinksListQueryRequestBuilder {
        <LinksListQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct LinksListQueryRequestBuilder {
    channel_id: Option<String>,
    cursor: Option<String>,
    from: Option<CalendarDay>,
    limit: Option<String>,
    post_id: Option<String>,
    to: Option<CalendarDay>,
}

impl LinksListQueryRequestBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn from(mut self, value: CalendarDay) -> Self {
        self.from = Some(value);
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn to(mut self, value: CalendarDay) -> Self {
        self.to = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`LinksListQueryRequest`].
    pub fn build(self) -> Result<LinksListQueryRequest, BuildError> {
        Ok(LinksListQueryRequest {
            channel_id: self.channel_id,
            cursor: self.cursor,
            from: self.from,
            limit: self.limit,
            post_id: self.post_id,
            to: self.to,
        })
    }
}
