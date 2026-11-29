pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct RecyclingResume {
    /// The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. Left out, the rule keeps its own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variants: Option<Vec<RecyclingVariant>>,
}

impl RecyclingResume {
    pub fn builder() -> RecyclingResumeBuilder {
        <RecyclingResumeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingResumeBuilder {
    variants: Option<Vec<RecyclingVariant>>,
}

impl RecyclingResumeBuilder {
    pub fn variants(mut self, value: Vec<RecyclingVariant>) -> Self {
        self.variants = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`RecyclingResume`].
    pub fn build(self) -> Result<RecyclingResume, BuildError> {
        Ok(RecyclingResume {
            variants: self.variants,
        })
    }
}
