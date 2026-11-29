pub use crate::prelude::*;

/// Who makes the workspace's images. `workspace`: the image provider the workspace brought, with its own key, outside Peal's allowance. `server`: the image model the server's operator set up.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum AssistantImageSource {
    Workspace,
    Server,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for AssistantImageSource {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Workspace => serializer.serialize_str("workspace"),
            Self::Server => serializer.serialize_str("server"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for AssistantImageSource {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "workspace" => Ok(Self::Workspace),
            "server" => Ok(Self::Server),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for AssistantImageSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Workspace => write!(f, "workspace"),
            Self::Server => write!(f, "server"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
