pub use crate::prelude::*;

/// Query parameters for get
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct LinksGetQueryRequest {
    /// The first UTC day to count clicks on, YYYY-MM-DD. The period is at most 92 days, both ends included; the 30 days that end today when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<CalendarDay>,
    /// The last UTC day to count clicks on, YYYY-MM-DD, included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<CalendarDay>,
}

impl LinksGetQueryRequest {
    pub fn builder() -> LinksGetQueryRequestBuilder {
        <LinksGetQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct LinksGetQueryRequestBuilder {
    from: Option<CalendarDay>,
    to: Option<CalendarDay>,
}

impl LinksGetQueryRequestBuilder {
    pub fn from(mut self, value: CalendarDay) -> Self {
        self.from = Some(value);
        self
    }

    pub fn to(mut self, value: CalendarDay) -> Self {
        self.to = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`LinksGetQueryRequest`].
    pub fn build(self) -> Result<LinksGetQueryRequest, BuildError> {
        Ok(LinksGetQueryRequest {
            from: self.from,
            to: self.to,
        })
    }
}
