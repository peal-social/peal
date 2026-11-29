pub use crate::prelude::*;

/// How an Instagram trial reel graduates to the account's followers: by hand (`manual`), or by its performance.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InstagramTrialReel {
    Manual,
    Performance,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InstagramTrialReel {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Manual => serializer.serialize_str("manual"),
            Self::Performance => serializer.serialize_str("performance"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InstagramTrialReel {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "manual" => Ok(Self::Manual),
            "performance" => Ok(Self::Performance),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InstagramTrialReel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Manual => write!(f, "manual"),
            Self::Performance => write!(f, "performance"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
