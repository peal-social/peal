pub use crate::prelude::*;

/// Why a workspace shows no figure. `twoStepRequired`: the workspace requires two-step verification, and the person's account does not have it on.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum OverviewRefusal {
    #[serde(rename = "twoStepRequired")]
    TwoStepRequired,
}
impl fmt::Display for OverviewRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::TwoStepRequired => "twoStepRequired",
        };
        write!(f, "{}", s)
    }
}
