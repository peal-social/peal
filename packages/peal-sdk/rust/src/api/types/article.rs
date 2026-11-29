pub use crate::prelude::*;

/// An article of the workspace: a post for one of its websites, with a title, a body, an excerpt, tags, categories and a cover.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Article {
    /// The user id of the member who wrote it, or null when an API key did.
    #[serde(rename = "authorId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    /// The article's body.
    pub body: ArticleBody,
    /// The categories' names, as the site shows them.
    #[serde(default)]
    pub categories: Vec<String>,
    /// The id of the website's channel.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The id of the image of the library that is the post's featured image, or null.
    #[serde(rename = "coverMediaId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover_media_id: Option<String>,
    /// When the article was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The short summary the site shows with the post, or null.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub excerpt: Option<String>,
    /// The article's id.
    #[serde(default)]
    pub id: String,
    /// What the site makes of the article when Peal sends it.
    #[serde(rename = "siteStatus")]
    pub site_status: ArticleSiteStatus,
    /// Where the article stands.
    pub state: ArticleState,
    /// The tags' names, as the site shows them.
    #[serde(default)]
    pub tags: Vec<String>,
    /// The article's title.
    #[serde(default)]
    pub title: String,
    /// When the article last changed, in UTC (ISO 8601).
    #[serde(rename = "updatedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub updated_at: DateTime<FixedOffset>,
}

impl Article {
    pub fn builder() -> ArticleBuilder {
        <ArticleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ArticleBuilder {
    author_id: Option<String>,
    body: Option<ArticleBody>,
    categories: Option<Vec<String>>,
    channel_id: Option<String>,
    cover_media_id: Option<String>,
    created_at: Option<DateTime<FixedOffset>>,
    excerpt: Option<String>,
    id: Option<String>,
    site_status: Option<ArticleSiteStatus>,
    state: Option<ArticleState>,
    tags: Option<Vec<String>>,
    title: Option<String>,
    updated_at: Option<DateTime<FixedOffset>>,
}

impl ArticleBuilder {
    pub fn author_id(mut self, value: impl Into<String>) -> Self {
        self.author_id = Some(value.into());
        self
    }

    pub fn body(mut self, value: ArticleBody) -> Self {
        self.body = Some(value);
        self
    }

    pub fn categories(mut self, value: Vec<String>) -> Self {
        self.categories = Some(value);
        self
    }

    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn cover_media_id(mut self, value: impl Into<String>) -> Self {
        self.cover_media_id = Some(value.into());
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn excerpt(mut self, value: impl Into<String>) -> Self {
        self.excerpt = Some(value.into());
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn site_status(mut self, value: ArticleSiteStatus) -> Self {
        self.site_status = Some(value);
        self
    }

    pub fn state(mut self, value: ArticleState) -> Self {
        self.state = Some(value);
        self
    }

    pub fn tags(mut self, value: Vec<String>) -> Self {
        self.tags = Some(value);
        self
    }

    pub fn title(mut self, value: impl Into<String>) -> Self {
        self.title = Some(value.into());
        self
    }

    pub fn updated_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.updated_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`Article`].
    /// This method will fail if any of the following fields are not set:
    /// - [`body`](ArticleBuilder::body)
    /// - [`categories`](ArticleBuilder::categories)
    /// - [`channel_id`](ArticleBuilder::channel_id)
    /// - [`created_at`](ArticleBuilder::created_at)
    /// - [`id`](ArticleBuilder::id)
    /// - [`site_status`](ArticleBuilder::site_status)
    /// - [`state`](ArticleBuilder::state)
    /// - [`tags`](ArticleBuilder::tags)
    /// - [`title`](ArticleBuilder::title)
    /// - [`updated_at`](ArticleBuilder::updated_at)
    pub fn build(self) -> Result<Article, BuildError> {
        Ok(Article {
            author_id: self.author_id,
            body: self.body.ok_or_else(|| BuildError::missing_field("body"))?,
            categories: self
                .categories
                .ok_or_else(|| BuildError::missing_field("categories"))?,
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            cover_media_id: self.cover_media_id,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            excerpt: self.excerpt,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            site_status: self
                .site_status
                .ok_or_else(|| BuildError::missing_field("site_status"))?,
            state: self
                .state
                .ok_or_else(|| BuildError::missing_field("state"))?,
            tags: self.tags.ok_or_else(|| BuildError::missing_field("tags"))?,
            title: self
                .title
                .ok_or_else(|| BuildError::missing_field("title"))?,
            updated_at: self
                .updated_at
                .ok_or_else(|| BuildError::missing_field("updated_at"))?,
        })
    }
}
