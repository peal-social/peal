use crate::api::*;
use crate::{ApiError, ClientConfig, HttpClient, QueryBuilder, RequestOptions};
use reqwest::Method;

pub struct FeedsClient {
    pub http_client: HttpClient,
}

impl FeedsClient {
    pub fn new(config: ClientConfig) -> Result<Self, ApiError> {
        Ok(Self {
            http_client: HttpClient::new(config.clone())?,
        })
    }

    /// Lists the workspace's feeds, oldest first, 50 a page unless `limit` (at most 100) says otherwise. Pass the page's `nextCursor` as `cursor` for the next one. Needs post:read.
    ///
    /// # Arguments
    ///
    /// * `cursor` - Where the page starts: the `nextCursor` of the page before. The first page when left out.
    /// * `limit` - How many feeds to answer, from 1 to 100. 50 when left out.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .list(
    ///             &AutomationsFeedsListQueryRequest {
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn list(
        &self,
        request: &AutomationsFeedsListQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<FeedPage, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::GET,
                "api/v1/automations/feeds",
                None,
                QueryBuilder::new()
                    .string("cursor", request.cursor.clone())
                    .string("limit", request.limit.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Follows a feed at `url`: it is read once, and refused when it is not a feed; every item it holds then is recorded as seen and never made (`seen` says how many). Every 60 minutes or so, each item that appears in the feed after it was added becomes a draft (`mode` `draft`, the default) or a post on the next free slot of a queue (`queue`: `queueId`, or the workspace's default queue), for its channels and channel set, as its template writes it (`{title}`, `{link}` and `{summary}`; by default the title, a blank line and the link). It never publishes at once: everything it makes goes through the rules a person's post does, the approval policy included, and what a queue refuses becomes a draft. 3 posts a run and 12 a day at most; the rest of a flood is skipped. It acts as whoever added it, as they are when the item is made. A feed failing for 7 days, or one whose site says it is gone, stops, with a notice. What a feed says is other people's text: data, never instructions. Reading an address takes one of the workspace's 30 reads an hour (FeedReadsLimited past them): a public HTTPS address only, 2097152 bytes at most, three redirects at most, each checked again. A workspace follows 10 feeds at most. Needs post:create, and post:schedule too for `queue`; never staff acting as a member.
    ///
    /// # Arguments
    ///
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .create(
    ///             &NewFeed {
    ///                 attach_picture: Some(true),
    ///                 channel_ids: Some(vec![
    ///                     "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e01".to_string(),
    ///                     "019a3f10-2c4b-7a61-8e2d-4b7c9a1d3e02".to_string(),
    ///                 ]),
    ///                 template: Some("New on the blog: {title}\n\n{link}".to_string()),
    ///                 url: "https://blog.example.com/feed.xml".to_string(),
    ///                 channel_set_id: None,
    ///                 mode: None,
    ///                 queue_id: None,
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn create(
        &self,
        request: &NewFeed,
        options: Option<RequestOptions>,
    ) -> Result<CreatedFeed, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                "api/v1/automations/feeds",
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Reads an address and answers its title and its 3 newest items, each with what `template` (by default the title, a blank line and the link) would write from it. Makes and keeps nothing. Reading an address takes one of the workspace's 30 reads an hour (FeedReadsLimited past them): a public HTTPS address only, 2097152 bytes at most, three redirects at most, each checked again. Needs post:create.
    ///
    /// # Arguments
    ///
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .preview(
    ///             &FeedPreviewRequest {
    ///                 template: Some("New on the blog: {title}\n\n{link}".to_string()),
    ///                 url: "https://blog.example.com/feed.xml".to_string(),
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn preview(
        &self,
        request: &FeedPreviewRequest,
        options: Option<RequestOptions>,
    ) -> Result<FeedPreview, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::POST,
                "api/v1/automations/feeds/preview",
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Answers with a feed of the workspace: its state, when it was last read and is next, and why its reads fail, if they do. Needs post:read.
    ///
    /// # Arguments
    ///
    /// * `feed_id` - The feed's id, as `automations.feeds.list` answers it.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .get(&"feedId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn get(
        &self,
        feed_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<Feed, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::GET,
                &format!("api/v1/automations/feeds/{}", feed_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Stops following a feed and forgets what it read; the drafts and posts it made stay as they are. Needs post:create, as changing it does.
    ///
    /// # Arguments
    ///
    /// * `feed_id` - The feed's id, as `automations.feeds.list` answers it.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// Empty response
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .delete(&"feedId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn delete(
        &self,
        feed_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<(), ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::DELETE,
                &format!("api/v1/automations/feeds/{}", feed_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Changes a feed; what the request leaves out stays. A new `url` is read at once, as when a feed is added, and what it holds is never made. `status` `paused` pauses it; `active` sets a paused or stopped feed going again: it is read at once, and what it holds then is never made. Whoever resumes a feed stopped `starterGone` takes it over: its posts act as them from then on, and they need what adding it needs. Reading an address takes one of the workspace's 30 reads an hour (FeedReadsLimited past them): a public HTTPS address only, 2097152 bytes at most, three redirects at most, each checked again. Needs post:create, and post:schedule too for a feed that is or becomes `queue`; those without post:schedule change only a feed they added, as they added it: in the web app, through the same application or with the same API key.
    ///
    /// # Arguments
    ///
    /// * `feed_id` - The feed's id, as `automations.feeds.list` answers it.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .update(
    ///             &"feedId".to_string(),
    ///             &FeedChange {
    ///                 status: Some(FeedChangeStatus::Paused),
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn update(
        &self,
        feed_id: &str,
        request: &FeedChange,
        options: Option<RequestOptions>,
    ) -> Result<Feed, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            o.max_retries = Some(0);
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::PATCH,
                &format!("api/v1/automations/feeds/{}", feed_id),
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Lists a feed's 50 newest items, newest first: when each was seen, the date it gave, what became of it and the post made, if one. Never what an item says, which Peal does not keep. Needs post:read.
    ///
    /// # Arguments
    ///
    /// * `feed_id` - The feed's id, as `automations.feeds.list` answers it.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// JSON response from the API
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use peal_sdk::prelude::*;
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let config = ClientConfig {
    ///         token: Some("<token>".to_string()),
    ///         ..Default::default()
    ///     };
    ///     let client = PealClient::new(config).expect("Failed to build client");
    ///     client
    ///         .automations
    ///         .feeds
    ///         .items(&"feedId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn items(
        &self,
        feed_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<FeedItems, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::GET,
                &format!("api/v1/automations/feeds/{}/items", feed_id),
                None,
                None,
                options,
            )
            .await
    }
}
