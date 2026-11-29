pub use crate::prelude::*;

/// Why the provider chosen for voice-overs or transcripts gave none. `settingsRefused`: it refused the key, the account or the model (401, 402, 403, 404). `addressRefused`: its address is not one Peal sends to. `redirected`: it answered with a redirect, which Peal never follows. `unreachable`: it could not be reached, or was busy (429, 5xx). `refused`: it refused this request (its content rules, a setting the model does not take, a voice it does not know). `timedOut`: it took longer than Peal waits. `unusableAnswer`: it answered with no audio or text Peal can use, or with a file the media library does not take.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum AudioFailureReason {
    SettingsRefused,
    AddressRefused,
    Redirected,
    Unreachable,
    Refused,
    TimedOut,
    UnusableAnswer,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for AudioFailureReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::SettingsRefused => serializer.serialize_str("settingsRefused"),
            Self::AddressRefused => serializer.serialize_str("addressRefused"),
            Self::Redirected => serializer.serialize_str("redirected"),
            Self::Unreachable => serializer.serialize_str("unreachable"),
            Self::Refused => serializer.serialize_str("refused"),
            Self::TimedOut => serializer.serialize_str("timedOut"),
            Self::UnusableAnswer => serializer.serialize_str("unusableAnswer"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for AudioFailureReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "settingsRefused" => Ok(Self::SettingsRefused),
            "addressRefused" => Ok(Self::AddressRefused),
            "redirected" => Ok(Self::Redirected),
            "unreachable" => Ok(Self::Unreachable),
            "refused" => Ok(Self::Refused),
            "timedOut" => Ok(Self::TimedOut),
            "unusableAnswer" => Ok(Self::UnusableAnswer),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for AudioFailureReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SettingsRefused => write!(f, "settingsRefused"),
            Self::AddressRefused => write!(f, "addressRefused"),
            Self::Redirected => write!(f, "redirected"),
            Self::Unreachable => write!(f, "unreachable"),
            Self::Refused => write!(f, "refused"),
            Self::TimedOut => write!(f, "timedOut"),
            Self::UnusableAnswer => write!(f, "unusableAnswer"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
