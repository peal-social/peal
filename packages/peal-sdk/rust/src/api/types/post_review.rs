pub use crate::prelude::*;

/// A post's review: its comments, oldest first, its approvals, newest first, and the post as each of its channels will receive it now, which is what the pending approval is for. Decide on what this answer shows, with the `id` and `subjectHash` of its pending approval.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PostReview {
    /// The approvals asked for the post and what was decided, newest first.
    #[serde(default)]
    pub approvals: Vec<ApprovalRequest>,
    /// The post as each of its channels will receive it now.
    #[serde(default)]
    pub channels: Vec<ReviewedChannel>,
    /// The post's comments, oldest first.
    #[serde(default)]
    pub comments: Vec<ReviewComment>,
    /// The files the post shows, in order.
    #[serde(default)]
    pub media: Vec<ReviewedMedia>,
    /// The poll the post asks with its first part. An approval covers it. Left out on a post without one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
}

impl PostReview {
    pub fn builder() -> PostReviewBuilder {
        <PostReviewBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostReviewBuilder {
    approvals: Option<Vec<ApprovalRequest>>,
    channels: Option<Vec<ReviewedChannel>>,
    comments: Option<Vec<ReviewComment>>,
    media: Option<Vec<ReviewedMedia>>,
    poll: Option<Poll>,
}

impl PostReviewBuilder {
    pub fn approvals(mut self, value: Vec<ApprovalRequest>) -> Self {
        self.approvals = Some(value);
        self
    }

    pub fn channels(mut self, value: Vec<ReviewedChannel>) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn comments(mut self, value: Vec<ReviewComment>) -> Self {
        self.comments = Some(value);
        self
    }

    pub fn media(mut self, value: Vec<ReviewedMedia>) -> Self {
        self.media = Some(value);
        self
    }

    pub fn poll(mut self, value: Poll) -> Self {
        self.poll = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostReview`].
    /// This method will fail if any of the following fields are not set:
    /// - [`approvals`](PostReviewBuilder::approvals)
    /// - [`channels`](PostReviewBuilder::channels)
    /// - [`comments`](PostReviewBuilder::comments)
    /// - [`media`](PostReviewBuilder::media)
    pub fn build(self) -> Result<PostReview, BuildError> {
        Ok(PostReview {
            approvals: self
                .approvals
                .ok_or_else(|| BuildError::missing_field("approvals"))?,
            channels: self
                .channels
                .ok_or_else(|| BuildError::missing_field("channels"))?,
            comments: self
                .comments
                .ok_or_else(|| BuildError::missing_field("comments"))?,
            media: self
                .media
                .ok_or_else(|| BuildError::missing_field("media"))?,
            poll: self.poll,
        })
    }
}
