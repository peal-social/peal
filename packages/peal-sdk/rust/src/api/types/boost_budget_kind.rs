pub use crate::prelude::*;

/// `total` for the whole run, `daily` for each day of it.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum BoostBudgetKind {
    Total,
    Daily,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for BoostBudgetKind {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Total => serializer.serialize_str("total"),
            Self::Daily => serializer.serialize_str("daily"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for BoostBudgetKind {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "total" => Ok(Self::Total),
            "daily" => Ok(Self::Daily),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for BoostBudgetKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Total => write!(f, "total"),
            Self::Daily => write!(f, "daily"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
