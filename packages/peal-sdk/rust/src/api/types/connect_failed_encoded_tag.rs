pub use crate::prelude::*;

/// The kind of object, always `ConnectFailed`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum ConnectFailedEncodedTag {
    ConnectFailed,
}
impl fmt::Display for ConnectFailedEncodedTag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::ConnectFailed => "ConnectFailed",
        };
        write!(f, "{}", s)
    }
}
