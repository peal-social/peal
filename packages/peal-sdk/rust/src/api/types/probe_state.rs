pub use crate::prelude::*;

/// Why an uploaded file is not ready yet. `pending`: it has not been probed yet. `unavailable`: the server has no probe for its kind (a video, on a server without ffprobe); it stays uploaded until a server with the probe completes it again. `unreadable`: the file is damaged, or in another format. `timedOut`: reading it took too long. `toolFailed`: the probing program failed. `tooLarge`: the store served more bytes than declared. `tooManyPages`: a document of more than 300 pages, which no platform shows. Completing the upload again probes the file again, but for `tooLarge`, `tooManyPages` and an `unreadable` image or document, which only a new upload fixes.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum ProbeState {
    Pending,
    Unavailable,
    Unreadable,
    TimedOut,
    TooLarge,
    ToolFailed,
    TooManyPages,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for ProbeState {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Pending => serializer.serialize_str("pending"),
            Self::Unavailable => serializer.serialize_str("unavailable"),
            Self::Unreadable => serializer.serialize_str("unreadable"),
            Self::TimedOut => serializer.serialize_str("timedOut"),
            Self::TooLarge => serializer.serialize_str("tooLarge"),
            Self::ToolFailed => serializer.serialize_str("toolFailed"),
            Self::TooManyPages => serializer.serialize_str("tooManyPages"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for ProbeState {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "pending" => Ok(Self::Pending),
            "unavailable" => Ok(Self::Unavailable),
            "unreadable" => Ok(Self::Unreadable),
            "timedOut" => Ok(Self::TimedOut),
            "tooLarge" => Ok(Self::TooLarge),
            "toolFailed" => Ok(Self::ToolFailed),
            "tooManyPages" => Ok(Self::TooManyPages),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for ProbeState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pending => write!(f, "pending"),
            Self::Unavailable => write!(f, "unavailable"),
            Self::Unreadable => write!(f, "unreadable"),
            Self::TimedOut => write!(f, "timedOut"),
            Self::TooLarge => write!(f, "tooLarge"),
            Self::ToolFailed => write!(f, "toolFailed"),
            Self::TooManyPages => write!(f, "tooManyPages"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
