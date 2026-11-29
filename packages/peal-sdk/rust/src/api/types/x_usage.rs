pub use crate::prelude::*;

/// A workspace's use of X's API on a server that bills, which X bills per call and Peal passes through at X's published rates (the rate card's `x.rates`), within the billing account's `x` ceiling: publishing to an X channel always counts, reading its counts only when `reads` is on.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct XUsage {
    /// Whether the workspace reads its X channels' counts, which X bills.
    #[serde(default)]
    pub reads: bool,
    /// When `reads` last changed, in UTC (ISO 8601). Null when it never did, so it is off.
    #[serde(rename = "setAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub set_at: Option<DateTime<FixedOffset>>,
}

impl XUsage {
    pub fn builder() -> XUsageBuilder {
        <XUsageBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct XUsageBuilder {
    reads: Option<bool>,
    set_at: Option<DateTime<FixedOffset>>,
}

impl XUsageBuilder {
    pub fn reads(mut self, value: bool) -> Self {
        self.reads = Some(value);
        self
    }

    pub fn set_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.set_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`XUsage`].
    /// This method will fail if any of the following fields are not set:
    /// - [`reads`](XUsageBuilder::reads)
    pub fn build(self) -> Result<XUsage, BuildError> {
        Ok(XUsage {
            reads: self
                .reads
                .ok_or_else(|| BuildError::missing_field("reads"))?,
            set_at: self.set_at,
        })
    }
}
