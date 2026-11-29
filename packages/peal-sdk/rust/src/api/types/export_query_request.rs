pub use crate::prelude::*;

/// Query parameters for export
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ExportQueryRequest {
    /// The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days: Option<String>,
    /// The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<CalendarDay>,
    /// The IANA time zone the days run in, such as Europe/Paris.
    #[serde(rename = "timeZone")]
    #[serde(default)]
    pub time_zone: String,
    /// The range's last day, YYYY-MM-DD, included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<CalendarDay>,
    /// How the file is written: `csv` (the default), RFC 4180 with a header line first, or `json`, one JSON object a line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<AnalyticsExportFormat>,
    /// What the file lists: `posts`, each post published in the range on each channel with its latest counts; `accounts`, each channel's account day by day.
    pub kind: AnalyticsExportKind,
}

impl ExportQueryRequest {
    pub fn builder() -> ExportQueryRequestBuilder {
        <ExportQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ExportQueryRequestBuilder {
    days: Option<String>,
    from: Option<CalendarDay>,
    time_zone: Option<String>,
    to: Option<CalendarDay>,
    format: Option<AnalyticsExportFormat>,
    kind: Option<AnalyticsExportKind>,
}

impl ExportQueryRequestBuilder {
    pub fn days(mut self, value: impl Into<String>) -> Self {
        self.days = Some(value.into());
        self
    }

    pub fn from(mut self, value: CalendarDay) -> Self {
        self.from = Some(value);
        self
    }

    pub fn time_zone(mut self, value: impl Into<String>) -> Self {
        self.time_zone = Some(value.into());
        self
    }

    pub fn to(mut self, value: CalendarDay) -> Self {
        self.to = Some(value);
        self
    }

    pub fn format(mut self, value: AnalyticsExportFormat) -> Self {
        self.format = Some(value);
        self
    }

    pub fn kind(mut self, value: AnalyticsExportKind) -> Self {
        self.kind = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ExportQueryRequest`].
    /// This method will fail if any of the following fields are not set:
    /// - [`time_zone`](ExportQueryRequestBuilder::time_zone)
    /// - [`kind`](ExportQueryRequestBuilder::kind)
    pub fn build(self) -> Result<ExportQueryRequest, BuildError> {
        Ok(ExportQueryRequest {
            days: self.days,
            from: self.from,
            time_zone: self
                .time_zone
                .ok_or_else(|| BuildError::missing_field("time_zone"))?,
            to: self.to,
            format: self.format,
            kind: self.kind.ok_or_else(|| BuildError::missing_field("kind"))?,
        })
    }
}
