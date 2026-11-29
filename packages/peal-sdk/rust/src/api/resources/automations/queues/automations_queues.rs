use crate::api::*;
use crate::{ApiError, ClientConfig, HttpClient, QueryBuilder, RequestOptions};
use reqwest::Method;

pub struct QueuesClient {
    pub http_client: HttpClient,
}

impl QueuesClient {
    pub fn new(config: ClientConfig) -> Result<Self, ApiError> {
        Ok(Self {
            http_client: HttpClient::new(config.clone())?,
        })
    }

    /// Lists the workspace's queues, the default first, then by name, each with its slots, its channels and those of them disconnected since (`unavailableChannelIds`). Needs post:read and channel:read.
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
    ///     client.automations.queues.list(None).await;
    /// }
    /// ```
    pub async fn list(&self, options: Option<RequestOptions>) -> Result<Vec<Queue>, ApiError> {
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
                "api/v1/automations/queues",
                None,
                None,
                options,
            )
            .await
    }

    /// Saves a queue. A slot is a weekday and a time of day (`HH:mm`) in the queue's IANA time zone, each pair once, 100 at most: a time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens once. A queue may be for some of the workspace's channels (`channelIds`, connected ones, 50 at most) and one channel set (`channelSetId`), which a post added to it goes to when it names none. Its name is one no other queue of the workspace has, whatever its case. `isDefault` makes it the workspace's default queue, the one a post added to no queue in particular takes, instead of the one that was. The first queue of a workspace is its default. A workspace keeps 20 queues at most. Needs post:update and channel:read.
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
    ///         .queues
    ///         .create(
    ///             &QueueDetails {
    ///                 channel_ids: Some(vec![
    ///                     "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34".to_string(),
    ///                     "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45".to_string(),
    ///                 ]),
    ///                 is_default: Some(true),
    ///                 name: "Weekday mornings".to_string(),
    ///                 slots: vec![
    ///                     QueueSlot {
    ///                         day: Weekday::Monday,
    ///                         time: SlotTime("09:30".to_string()),
    ///                     },
    ///                     QueueSlot {
    ///                         day: Weekday::Wednesday,
    ///                         time: SlotTime("09:30".to_string()),
    ///                     },
    ///                     QueueSlot {
    ///                         day: Weekday::Friday,
    ///                         time: SlotTime("11:00".to_string()),
    ///                     },
    ///                 ],
    ///                 time_zone: "Europe/London".to_string(),
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn create(
        &self,
        request: &QueueDetails,
        options: Option<RequestOptions>,
    ) -> Result<Queue, ApiError> {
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
                "api/v1/automations/queues",
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Answers with a queue of the workspace. Needs post:read and channel:read.
    ///
    /// # Arguments
    ///
    /// * `queue_id` - The queue's id, as `automations.queues.list` answers it.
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
    ///         .queues
    ///         .get(&"queueId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn get(
        &self,
        queue_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<Queue, ApiError> {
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
                &format!("api/v1/automations/queues/{}", queue_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Replaces a queue's name, zone, slots and channels: every channel must be connected now, so this is also how a disconnected one is taken out. A slot is a weekday and a time of day (`HH:mm`) in the queue's IANA time zone, each pair once, 100 at most: a time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens once. A queue may be for some of the workspace's channels (`channelIds`, connected ones, 50 at most) and one channel set (`channelSetId`), which a post added to it goes to when it names none. Its name is one no other queue of the workspace has, whatever its case. `isDefault` makes it the workspace's default queue, the one a post added to no queue in particular takes, instead of the one that was. Posts the queue placed keep their times: a slot that changed frees nothing and moves nothing. Saving the default with `isDefault` false, or without `isDefault`, leaves the workspace without one, and a post then sent to the default queue is refused (QueueNotFound): send `isDefault` true to keep it the default. Needs post:update and channel:read.
    ///
    /// # Arguments
    ///
    /// * `queue_id` - The queue's id, as `automations.queues.list` answers it.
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
    ///         .queues
    ///         .update(
    ///             &"queueId".to_string(),
    ///             &QueueDetails {
    ///                 channel_ids: Some(vec![
    ///                     "019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34".to_string(),
    ///                     "019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45".to_string(),
    ///                 ]),
    ///                 is_default: Some(true),
    ///                 name: "Weekday mornings".to_string(),
    ///                 slots: vec![
    ///                     QueueSlot {
    ///                         day: Weekday::Monday,
    ///                         time: SlotTime("09:30".to_string()),
    ///                     },
    ///                     QueueSlot {
    ///                         day: Weekday::Wednesday,
    ///                         time: SlotTime("09:30".to_string()),
    ///                     },
    ///                     QueueSlot {
    ///                         day: Weekday::Friday,
    ///                         time: SlotTime("11:00".to_string()),
    ///                     },
    ///                 ],
    ///                 time_zone: "Europe/London".to_string(),
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn update(
        &self,
        queue_id: &str,
        request: &QueueDetails,
        options: Option<RequestOptions>,
    ) -> Result<Queue, ApiError> {
        let options = {
            let mut o = options.unwrap_or_default();
            o.additional_headers
                .entry("Peal-Version".to_string())
                .or_insert_with(|| "2026-11-09".to_string());
            Some(o)
        };
        self.http_client
            .execute_request(
                Method::PUT,
                &format!("api/v1/automations/queues/{}", queue_id),
                Some(serde_json::to_value(request).map_err(ApiError::Serialization)?),
                None,
                options,
            )
            .await
    }

    /// Deletes a queue. The posts it placed stay scheduled at their times, and no longer name it (`queueId` null). Deleting the default leaves the workspace without one until another is made default. Needs post:update.
    ///
    /// # Arguments
    ///
    /// * `queue_id` - The queue's id, as `automations.queues.list` answers it.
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
    ///         .queues
    ///         .delete(&"queueId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn delete(
        &self,
        queue_id: &str,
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
                &format!("api/v1/automations/queues/{}", queue_id),
                None,
                None,
                options,
            )
            .await
    }

    /// Lists the queue's next `count` slots after now (10 unless given, 50 at most), each with the post that holds it, or null, and `nextFree`, the slot a post added now would take, which may come after them; null with `noRoom` when there is none: the queue has no slot (`noSlots`), or every slot of the next 366 days is taken (`full`). A slot is taken while a post the queue placed is scheduled, awaiting approval or publishing at exactly that instant. The preview holds nothing: the slot is decided when the post is added. Needs post:read.
    ///
    /// # Arguments
    ///
    /// * `queue_id` - The queue's id, as `automations.queues.list` answers it.
    /// * `count` - How many slots to list, from 1 to 50. 10 when left out.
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
    ///         .queues
    ///         .slots(
    ///             &"queueId".to_string(),
    ///             &SlotsQueryRequest {
    ///                 ..Default::default()
    ///             },
    ///             None,
    ///         )
    ///         .await;
    /// }
    /// ```
    pub async fn slots(
        &self,
        queue_id: &str,
        request: &SlotsQueryRequest,
        options: Option<RequestOptions>,
    ) -> Result<QueuePreview, ApiError> {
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
                &format!("api/v1/automations/queues/{}/slots", queue_id),
                None,
                QueryBuilder::new()
                    .string("count", request.count.clone())
                    .build(),
                options,
            )
            .await
    }

    /// Moves the posts that wait in the queue (scheduled or awaiting approval, after now) onto its slots as they are now, after its timetable changed: in the order of their times, the first onto the first free slot, and so on, those moved by hand included; a slot a publishing post holds is skipped. Each move is what moving a post by hand does (a new time, the month's room in the plan, and `post.scheduled` told for a scheduled post), but for approvals: a scheduled post goes through the approval policy as the caller's, and a post that waits for an approval keeps waiting, at its new time, whoever calls, under the request it had (`post.approval_requested` is told with the new time, and nobody is asked again to decide); moving it by hand is how a caller whose posts need no approval schedules it. A post already on its slot is left as it is. Answers how many posts moved, how many were left where they were (on their slots already, scheduled ones when the caller may only ask for posts to go out, or those moved, sent back or cancelled by someone else meanwhile), and how many remain unplaced: it stops, keeping what it moved, at a month the plan has no room in (`stoppedBy` `planLimit`), when no slot is left within 366 days (`full`), or when the queue was saved meanwhile (`changed`); call it again to go on. Called twice, the second call moves nothing. QueueHasNoRoom (`noSlots`) for a queue without slots. Needs post:schedule, or post:create where posts wait for an approval.
    ///
    /// # Arguments
    ///
    /// * `queue_id` - The queue's id, as `automations.queues.list` answers it.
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
    ///         .queues
    ///         .reshuffle(&"queueId".to_string(), None)
    ///         .await;
    /// }
    /// ```
    pub async fn reshuffle(
        &self,
        queue_id: &str,
        options: Option<RequestOptions>,
    ) -> Result<QueueReshuffle, ApiError> {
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
                &format!("api/v1/automations/queues/{}/reshuffle", queue_id),
                None,
                None,
                options,
            )
            .await
    }
}
