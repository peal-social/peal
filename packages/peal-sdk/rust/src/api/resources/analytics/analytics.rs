use crate::api::*;
use crate::{ApiError, ByteStream, ClientConfig, HttpClient, QueryBuilder, RequestOptions};
use reqwest::Method;

pub struct AnalyticsClient {
    pub http_client: HttpClient,
}

impl AnalyticsClient {
    pub fn new(config: ClientConfig) -> Result<Self, ApiError> {
        Ok(Self {
            http_client: HttpClient::new(config.clone())?,
        })
    }

    /// Sums up the posts published from `from` to `to`, both included and at most 366 days, as days run in `timeZone` (an IANA zone such as Europe/Paris): their latest counts in all and by channel, what they gained each day, and the five with the most engagement (likes, reposts, replies and quotes). Counts are read from the platforms every hour for 48 hours after a post goes live, then every day until it is 30 days old. Needs analytics:read.
    ///
    /// # Arguments
    ///
    /// * `from` - The range's first day, YYYY-MM-DD: at most 366 days before `to`, both included.
    /// * `time_zone` - The IANA time zone the days run in, such as Europe/Paris.
    /// * `to` - The range's last day, YYYY-MM-DD, included.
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
    ///         .analytics
    ///         .summary(
    ///             &SummaryQueryRequest {
    ///                 from: CalendarDay(NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap()),
    ///                 time_zone: "timeZone".to_string(),
    ///                 to: CalendarDay(NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap()),
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn summary(
        &self,
        request: &SummaryQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<AnalyticsSummary, ApiError> {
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
                "api/v1/analytics/summary",
                None,
                QueryBuilder::new()
                    .serialize("from", Some(request.from.clone()))
                    .string("timeZone", request.time_zone.clone())
                    .serialize("to", Some(request.to.clone()))
                    .build(),
                options,
            )
            .await
    }

    /// Answers a workspace's analytics over a range in one call: the totals of the posts published in it and of those published in the range before, of the same length, so a client shows the trend; followers at the end of each and their change; the same by channel and by platform; each day's gains, followers and account views; and the `topPosts` (5 unless said, 25 at most) with the most engagement. The range is `days` (7, 30 or 90: that many days ending today in `timeZone`), or `from` and `to`, both included and at most 366 days; `timeZone` is an IANA zone such as Europe/Paris. Followers are kept from the day a channel is connected, read once a day; a number a platform does not give is null, never zero. Needs analytics:read.
    ///
    /// # Arguments
    ///
    /// * `days` - The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
    /// * `from` - The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
    /// * `time_zone` - The IANA time zone the days run in, such as Europe/Paris.
    /// * `to` - The range's last day, YYYY-MM-DD, included.
    /// * `top_posts` - How many posts to rank, from 0 to 25. 5 when left out.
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
    ///         .analytics
    ///         .dashboard(
    ///             &DashboardQueryRequest {
    ///                 from: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 time_zone: "timeZone".to_string(),
    ///                 to: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 days: None,
    ///                 top_posts: None,
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn dashboard(
        &self,
        request: &DashboardQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<AnalyticsDashboard, ApiError> {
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
                "api/v1/analytics/dashboard",
                None,
                QueryBuilder::new()
                    .string("days", request.days.clone())
                    .serialize("from", request.from.clone())
                    .string("timeZone", request.time_zone.clone())
                    .serialize("to", request.to.clone())
                    .string("topPosts", request.top_posts.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Answers one channel's numbers day by day: its followers, the accounts it follows and its posts as read each UTC day, the views and reach its platform counted, and what its posts published in the range gained. The range is `days` (7, 30 or 90: that many days ending today in `timeZone`), or `from` and `to`, both included and at most 366 days; `timeZone` is an IANA zone such as Europe/Paris. A channel Peal has read nothing of answers days without numbers. Needs analytics:read.
    ///
    /// # Arguments
    ///
    /// * `channel_id` - The channel's id, as `channels.list` answers it.
    /// * `days` - The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
    /// * `from` - The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
    /// * `time_zone` - The IANA time zone the days run in, such as Europe/Paris.
    /// * `to` - The range's last day, YYYY-MM-DD, included.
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
    ///         .analytics
    ///         .channel(
    ///             &"channelId".to_string(),
    ///             &ChannelQueryRequest {
    ///                 from: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 time_zone: "timeZone".to_string(),
    ///                 to: Some(CalendarDay(
    ///                     NaiveDate::parse_from_str("2026-11-29", "%Y-%m-%d").unwrap(),
    ///                 )),
    ///                 days: None,
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn channel(
        &self,
        channel_id: &str,
        request: &ChannelQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<ChannelSeries, ApiError> {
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
                &format!("api/v1/analytics/channels/{}", channel_id),
                None,
                QueryBuilder::new()
                    .string("days", request.days.clone())
                    .serialize("from", request.from.clone())
                    .string("timeZone", request.time_zone.clone())
                    .serialize("to", request.to.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Streams the workspace's analytics as a file: `kind=posts` lists each post published in the range on each channel with its latest counts, `kind=accounts` each channel's account day by day. `format=csv` (the default) writes a header line then one line a row, as RFC 4180; `format=json` writes one JSON object a line (`application/x-ndjson`). A number a platform does not give is empty in CSV and null in JSON. The range is `days` (7, 30 or 90: that many days ending today in `timeZone`), or `from` and `to`, both included and at most 366 days; `timeZone` is an IANA zone such as Europe/Paris. Needs analytics:read.
    ///
    /// # Arguments
    ///
    /// * `days` - The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
    /// * `from` - The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
    /// * `time_zone` - The IANA time zone the days run in, such as Europe/Paris.
    /// * `to` - The range's last day, YYYY-MM-DD, included.
    /// * `format` - How the file is written: `csv` (the default), RFC 4180 with a header line first, or `json`, one JSON object a line.
    /// * `kind` - What the file lists: `posts`, each post published in the range on each channel with its latest counts; `accounts`, each channel's account day by day.
    /// * `options` - Additional request options such as headers, timeout, etc.
    ///
    /// # Returns
    ///
    /// Streaming file download (use .into_bytes() to collect or stream chunks)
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
    ///         .analytics
    ///         .export(
    ///             &ExportQueryRequest {
    ///                 time_zone: "timeZone".to_string(),
    ///                 kind: AnalyticsExportKind::Posts,
    ///                 days: None,
    ///                 from: None,
    ///                 to: None,
    ///                 format: None,
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn export(
        &self,
        request: &ExportQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<ByteStream, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_stream_request(
                Method::GET,
                "api/v1/analytics/export",
                None,
                QueryBuilder::new()
                    .string("days", request.days.clone())
                    .serialize("from", request.from.clone())
                    .string("timeZone", request.time_zone.clone())
                    .serialize("to", request.to.clone())
                    .serialize("format", request.format.clone())
                    .serialize("kind", Some(request.kind.clone()))
                    .build(),
                options,
            )
            .await
    }

    /// Answers when one channel's posts did best, by weekday and hour as `timeZone` (an IANA zone) runs them, over the last `days` (30, 90 or 180, 90 unless given; fewer where the platform lets Peal keep less): for each hour, how many of its posts went live in it and the median of what each was given, likes, reposts, replies and quotes together, those the platform gives (`counted` is false where it gives none). It describes this channel's past and predicts nothing: counts of different platforms are never added, an hour with fewer than 3 posts has no median, and a channel with fewer than 20 posts in the range answers `enough: false` with no ranking. `best` lists at most 5 hours, by median then by posts. Posts younger than 48 hours are left out (`recent`), as are posts Peal deleted from the platform. Needs analytics:read.
    ///
    /// # Arguments
    ///
    /// * `channel_id` - The channel's id, as `channels.list` answers it.
    /// * `days` - How many days ending today to read: 30, 90 or 180. 90 when left out.
    /// * `time_zone` - The IANA time zone the days run in, such as Europe/Paris.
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
    ///         .analytics
    ///         .best_times(
    ///             &BestTimesQueryRequest {
    ///                 channel_id: "channelId".to_string(),
    ///                 time_zone: "timeZone".to_string(),
    ///                 days: None,
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn best_times(
        &self,
        request: &BestTimesQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<BestTimes, ApiError> {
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
                "api/v1/analytics/best-times",
                None,
                QueryBuilder::new()
                    .string("channelId", request.channel_id.clone())
                    .string("days", request.days.clone())
                    .string("timeZone", request.time_zone.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Answers with the counts of a post on each channel it went live on, over time. A post not published yet, or whose counts were not read yet, has no targets. Needs analytics:read.
    ///
    /// # Arguments
    ///
    /// * `post_id` - The post's id.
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
    ///     client.analytics.post(&"postId".to_string(), None).await;
    /// }
    /// ```
    pub async fn post(
        &self,
        post_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<PostAnalytics, ApiError> {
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
                &format!("api/v1/analytics/posts/{}", post_id),
                None,
                None,
                options,
            )
            .await
    }
}
