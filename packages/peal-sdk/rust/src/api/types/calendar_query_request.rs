pub use crate::prelude::*;

/// Query parameters for calendar
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct CalendarQueryRequest {
    /// The start of the range, included, in UTC (ISO 8601). At most 62 days before `to`.
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub from: DateTime<FixedOffset>,
    /// The end of the range, excluded, in UTC (ISO 8601). After `from`, 62 days at most.
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub to: DateTime<FixedOffset>,
}

impl CalendarQueryRequest {
    pub fn builder() -> CalendarQueryRequestBuilder {
        <CalendarQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct CalendarQueryRequestBuilder {
    from: Option<DateTime<FixedOffset>>,
    to: Option<DateTime<FixedOffset>>,
}

impl CalendarQueryRequestBuilder {
    pub fn from(mut self, value: DateTime<FixedOffset>) -> Self {
        self.from = Some(value);
        self
    }

    pub fn to(mut self, value: DateTime<FixedOffset>) -> Self {
        self.to = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`CalendarQueryRequest`].
    /// This method will fail if any of the following fields are not set:
    /// - [`from`](CalendarQueryRequestBuilder::from)
    /// - [`to`](CalendarQueryRequestBuilder::to)
    pub fn build(self) -> Result<CalendarQueryRequest, BuildError> {
        Ok(CalendarQueryRequest {
            from: self.from.ok_or_else(|| BuildError::missing_field("from"))?,
            to: self.to.ok_or_else(|| BuildError::missing_field("to"))?,
        })
    }
}
