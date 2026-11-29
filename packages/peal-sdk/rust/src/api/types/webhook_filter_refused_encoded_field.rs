pub use crate::prelude::*;

/// The filter refused.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum WebhookFilterRefusedEncodedField {
    ChannelIds,
    WorkspaceIds,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for WebhookFilterRefusedEncodedField {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::ChannelIds => serializer.serialize_str("channelIds"),
            Self::WorkspaceIds => serializer.serialize_str("workspaceIds"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for WebhookFilterRefusedEncodedField {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "channelIds" => Ok(Self::ChannelIds),
            "workspaceIds" => Ok(Self::WorkspaceIds),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for WebhookFilterRefusedEncodedField {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ChannelIds => write!(f, "channelIds"),
            Self::WorkspaceIds => write!(f, "workspaceIds"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
