pub use crate::prelude::*;

/// When an article goes out: at `at`, or now when it is left out, with the time zone it is scheduled in.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ArticleTime {
    /// When Peal sends the article, in UTC (ISO 8601); it must not have passed. Left out, now.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub at: Option<DateTime<FixedOffset>>,
    /// The IANA time zone the article is scheduled in, such as `Europe/Paris` (InvalidTimeZone otherwise).
    #[serde(rename = "timeZone")]
    #[serde(default)]
    pub time_zone: String,
}

impl ArticleTime {
    pub fn builder() -> ArticleTimeBuilder {
        <ArticleTimeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ArticleTimeBuilder {
    at: Option<DateTime<FixedOffset>>,
    time_zone: Option<String>,
}

impl ArticleTimeBuilder {
    pub fn at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.at = Some(value);
        self
    }

    pub fn time_zone(mut self, value: impl Into<String>) -> Self {
        self.time_zone = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ArticleTime`].
    /// This method will fail if any of the following fields are not set:
    /// - [`time_zone`](ArticleTimeBuilder::time_zone)
    pub fn build(self) -> Result<ArticleTime, BuildError> {
        Ok(ArticleTime {
            at: self.at,
            time_zone: self
                .time_zone
                .ok_or_else(|| BuildError::missing_field("time_zone"))?,
        })
    }
}
