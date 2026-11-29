pub use crate::prelude::*;

/// Why a follow-up rule ended. `stopped`: a member stopped it. `completed`: every follow-up it armed on its post ended. `starterGone`: whoever started it can no longer publish. `channelGone`: its channel was disconnected.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum FollowUpEndReason {
    Stopped,
    Completed,
    StarterGone,
    ChannelGone,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for FollowUpEndReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Stopped => serializer.serialize_str("stopped"),
            Self::Completed => serializer.serialize_str("completed"),
            Self::StarterGone => serializer.serialize_str("starterGone"),
            Self::ChannelGone => serializer.serialize_str("channelGone"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for FollowUpEndReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "stopped" => Ok(Self::Stopped),
            "completed" => Ok(Self::Completed),
            "starterGone" => Ok(Self::StarterGone),
            "channelGone" => Ok(Self::ChannelGone),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for FollowUpEndReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Stopped => write!(f, "stopped"),
            Self::Completed => write!(f, "completed"),
            Self::StarterGone => write!(f, "starterGone"),
            Self::ChannelGone => write!(f, "channelGone"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
