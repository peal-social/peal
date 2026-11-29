pub use crate::prelude::*;

/// A published post's organic counts and paid numbers side by side, never summed: paid numbers are part of what a platform counts on the post.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PostAdPerformance {
    /// The post's boosts made through Peal.
    #[serde(default)]
    pub boosts: Vec<Boost>,
    /// The post's organic counts, one entry per channel it went out on. Empty for someone who may not read analytics.
    #[serde(default)]
    pub organic: Vec<OrganicCounts>,
    /// What the ads that promote the post did, one entry per ad account, as amounts of different currencies never add.
    #[serde(default)]
    pub paid: Vec<PostAdPerformancePaidItem>,
}

impl PostAdPerformance {
    pub fn builder() -> PostAdPerformanceBuilder {
        <PostAdPerformanceBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostAdPerformanceBuilder {
    boosts: Option<Vec<Boost>>,
    organic: Option<Vec<OrganicCounts>>,
    paid: Option<Vec<PostAdPerformancePaidItem>>,
}

impl PostAdPerformanceBuilder {
    pub fn boosts(mut self, value: Vec<Boost>) -> Self {
        self.boosts = Some(value);
        self
    }

    pub fn organic(mut self, value: Vec<OrganicCounts>) -> Self {
        self.organic = Some(value);
        self
    }

    pub fn paid(mut self, value: Vec<PostAdPerformancePaidItem>) -> Self {
        self.paid = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostAdPerformance`].
    /// This method will fail if any of the following fields are not set:
    /// - [`boosts`](PostAdPerformanceBuilder::boosts)
    /// - [`organic`](PostAdPerformanceBuilder::organic)
    /// - [`paid`](PostAdPerformanceBuilder::paid)
    pub fn build(self) -> Result<PostAdPerformance, BuildError> {
        Ok(PostAdPerformance {
            boosts: self
                .boosts
                .ok_or_else(|| BuildError::missing_field("boosts"))?,
            organic: self
                .organic
                .ok_or_else(|| BuildError::missing_field("organic"))?,
            paid: self.paid.ok_or_else(|| BuildError::missing_field("paid"))?,
        })
    }
}
