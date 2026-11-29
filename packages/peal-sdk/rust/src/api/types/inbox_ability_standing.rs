pub use crate::prelude::*;

/// Whether a channel has an ability. `available`: it has. `reconnect`: its platform has it, and the account must be connected again to allow it. `unsupported`: its platform does not offer it to the account, or Peal does not do it there yet.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InboxAbilityStanding {
    Available,
    Reconnect,
    Unsupported,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InboxAbilityStanding {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Available => serializer.serialize_str("available"),
            Self::Reconnect => serializer.serialize_str("reconnect"),
            Self::Unsupported => serializer.serialize_str("unsupported"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InboxAbilityStanding {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "available" => Ok(Self::Available),
            "reconnect" => Ok(Self::Reconnect),
            "unsupported" => Ok(Self::Unsupported),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InboxAbilityStanding {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Available => write!(f, "available"),
            Self::Reconnect => write!(f, "reconnect"),
            Self::Unsupported => write!(f, "unsupported"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
