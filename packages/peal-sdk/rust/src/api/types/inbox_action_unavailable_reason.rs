pub use crate::prelude::*;

/// Why an inbox action is unavailable, where the standing does not say it all. `windowClosed`: a direct message past the time its platform takes an answer.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum InboxActionUnavailableReason {
    #[serde(rename = "windowClosed")]
    WindowClosed,
}
impl fmt::Display for InboxActionUnavailableReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::WindowClosed => "windowClosed",
        };
        write!(f, "{}", s)
    }
}
