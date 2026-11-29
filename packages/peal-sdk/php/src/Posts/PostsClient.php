<?php

namespace Peal\Posts;

use Peal\Posts\Drafts\DraftsClient;
use Peal\Posts\Tags\TagsClient;
use Peal\Posts\Signatures\SignaturesClient;
use Psr\Http\Client\ClientInterface;
use Peal\Core\Client\RawClient;
use Peal\Posts\Requests\CalendarPostsRequest;
use Peal\Types\Post;
use Peal\Exceptions\PealException;
use Peal\Exceptions\PealApiException;
use Peal\Core\Json\JsonSerializer;
use Peal\Core\Json\JsonApiRequest;
use Peal\Environments;
use Peal\Core\Client\HttpMethod;
use Peal\Core\Json\JsonDecoder;
use JsonException;
use Psr\Http\Client\ClientExceptionInterface;
use Peal\Posts\Requests\ListPostsRequest;
use Peal\Types\PostPage;
use Peal\Posts\Requests\NewPost;
use Peal\Posts\Requests\BulkPosts;
use Peal\Types\BulkResult;
use Peal\Posts\Requests\PostImport;
use Peal\Types\ImportResult;
use Peal\Posts\Requests\PostToValidate;
use Peal\Types\PostValidation;
use Peal\Posts\Requests\UpdatePostsRequest;
use Peal\Posts\Requests\OutcomePostsRequest;
use Peal\Types\PublicationAttempt;
use Peal\Posts\Requests\PostTags;
use Peal\Posts\Requests\SchedulePost;
use Peal\Posts\Requests\ReschedulePostsRequest;
use Peal\Posts\Requests\QueuePost;
use Peal\Posts\Requests\ConfirmPostsRequest;
use Peal\Posts\Requests\UnpublishTargetPostsRequest;
use Peal\Types\LivePostChange;
use Peal\Posts\Requests\LivePostEdit;
use Peal\Types\PostUnpublish;
use Peal\Types\LivePostChanges;

class PostsClient
{
    /**
     * @var DraftsClient $drafts
     */
    public DraftsClient $drafts;

    /**
     * @var TagsClient $tags
     */
    public TagsClient $tags;

    /**
     * @var SignaturesClient $signatures
     */
    public SignaturesClient $signatures;

    /**
     * @var array{
     *   baseUrl?: string,
     *   client?: ClientInterface,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     * } $options @phpstan-ignore-next-line Property is used in endpoint methods via HttpEndpointGenerator
     */
    private array $options;

    /**
     * @var RawClient $client
     */
    private RawClient $client;

    /**
     * @param RawClient $client
     * @param ?array{
     *   baseUrl?: string,
     *   client?: ClientInterface,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     * } $options
     */
    public function __construct(
        RawClient $client,
        ?array $options = null,
    ) {
        $this->client = $client;
        $this->options = $options ?? [];
        $this->drafts = new DraftsClient($this->client, $this->options);
        $this->tags = new TagsClient($this->client, $this->options);
        $this->signatures = new SignaturesClient($this->client, $this->options);
    }

    /**
     * Lists the posts scheduled from `from` (included) to `to` (excluded), at most 62 days apart, by scheduled instant, with their channels and how each went. Drafts have no time and are not listed; cancelled posts are, with the time they had. Needs post:read.
     *
     * Example:
     * ```php
     * $client->posts->calendar(
     *     new CalendarPostsRequest([
     *         'from' => new DateTime('2024-01-15T09:30:00Z'),
     *         'to' => new DateTime('2024-01-15T09:30:00Z'),
     *     ]),
     * );
     * ```
     *
     * @param CalendarPostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?array<Post>
     * @throws PealException
     * @throws PealApiException
     */
    public function calendar(CalendarPostsRequest $request, ?array $options = null): ?array
    {
        $options = array_merge($this->options, $options ?? []);
        $query = [];
        $query['from'] = JsonSerializer::serializeDateTime($request->from);
        $query['to'] = JsonSerializer::serializeDateTime($request->to);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/calendar",
                    method: HttpMethod::GET,
                    query: $query,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return JsonDecoder::decodeArray($json, [Post::class]); // @phpstan-ignore-line
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Lists the workspace's posts, whatever their state, a page at a time: 20 unless `limit` (at most 100) says otherwise. Every filter given must hold: `status` (draft, scheduled, publishing, finished, cancelled), `outcome` (how a finished post ended, such as `failed` or `partiallyPublished`), `channelId` (posts with a target on that channel), `platform` (posts with a target on a connected channel of that platform), `tagId` (posts filed under that tag), `queueId` (posts that queue placed), `recyclingId` (posts that recycling rule made), `removed` (`true`: posts Peal deleted from at least one channel's platform; `false`: posts deleted from none), `from` (included) and `to` (excluded), on the scheduled instant, which leave out posts without a time, `createdVia` (`web`, `apiKey` or `application`) and `authorId`. `sort` orders them by creation (`createdDesc`, the default, or `createdAsc`) or by scheduled instant (`scheduledDesc`, `scheduledAsc`, which list only posts with a time). Pass the page's `nextCursor` as `cursor`, with the same filters and sort, for the next page: a cursor marks where its page ended, so posts created, moved or deleted meanwhile make no page repeat or skip one; a cursor of another sort, or none a page gave, is a bad request. Each post comes whole, with its targets, their status, address and failure reason, and `channels` gives the platform of each channel the page names. Needs post:read and channel:read.
     *
     * Example:
     * ```php
     * $client->posts->list(
     *     new ListPostsRequest([]),
     * );
     * ```
     *
     * @param ListPostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?PostPage
     * @throws PealException
     * @throws PealApiException
     */
    public function list(ListPostsRequest $request = new ListPostsRequest(), ?array $options = null): ?PostPage
    {
        $options = array_merge($this->options, $options ?? []);
        $query = [];
        if ($request->authorId != null) {
            $query['authorId'] = $request->authorId;
        }
        if ($request->channelId != null) {
            $query['channelId'] = $request->channelId;
        }
        if ($request->createdVia != null) {
            $query['createdVia'] = $request->createdVia;
        }
        if ($request->cursor != null) {
            $query['cursor'] = $request->cursor;
        }
        if ($request->from != null) {
            $query['from'] = JsonSerializer::serializeDateTime($request->from);
        }
        if ($request->limit != null) {
            $query['limit'] = $request->limit;
        }
        if ($request->outcome != null) {
            $query['outcome'] = $request->outcome;
        }
        if ($request->platform != null) {
            $query['platform'] = $request->platform;
        }
        if ($request->queueId != null) {
            $query['queueId'] = $request->queueId;
        }
        if ($request->recyclingId != null) {
            $query['recyclingId'] = $request->recyclingId;
        }
        if ($request->removed != null) {
            $query['removed'] = $request->removed;
        }
        if ($request->sort != null) {
            $query['sort'] = $request->sort;
        }
        if ($request->status != null) {
            $query['status'] = $request->status;
        }
        if ($request->tagId != null) {
            $query['tagId'] = $request->tagId;
        }
        if ($request->to != null) {
            $query['to'] = JsonSerializer::serializeDateTime($request->to);
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts",
                    method: HttpMethod::GET,
                    query: $query,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return PostPage::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Creates a post and sends it to some of the workspace's channels in one call: `when` is `now`, which publishes at once, `at` an instant, kept with its IANA time zone, or `queue`, which puts it on the next free slot of a queue (`queueId`, or the workspace's default queue), decided when the request is received so that posts sent together never take the same slot; it is then an ordinary scheduled post, through every rule a time chosen by hand goes through, the plan's room counted in the slot's month (PlanLimitReached, never a later month), and with no channel or channel set named it goes to the queue's (QueueHasNoRoom when the queue has no free slot within 366 days). Instead of listing channels, or beside them, it may name channel sets (`channelSets`, by id or name): it goes to their connected channels, with the options each set keeps where it gives none, and a channel of a set that is no longer connected is left out and told in the answer's `warnings`, never silently; a set none of whose channels is left, with no other channel, is refused (UnknownChannels). A channel on which it gives no options takes the channel's default options. `defaultSignatures` puts each channel's default signature under its text, and `signatureId` one signature on every channel: signatures are text of the post, counted against each platform's limit, and never added twice. It goes through every rule scheduling a draft does (each platform's limits on text, media and options, the account's own, the plan's), and answers every violation at once (PostContentInvalid): nothing is made then. In a workspace that asks for approvals, a post that needs one is answered with the status `awaitingApproval`: it keeps its time and goes out only once it is approved. What it publishes reaches the platforms' public, and cannot be taken back from Peal once it is out; until its time, cancel or unschedule it. Send an `Idempotency-Key` header (any text of your choosing, at most 255 characters, such as a UUID) to make a request safe to send again: within 24 hours, the same key with the same body answers the post the first request made, as it now stands, and makes no other; the same key with another body is refused (IdempotencyKeyReused), and answers PostNotFound once that post was deleted. Keys are kept per workspace, as digests. Apart from keys, a post whose content already goes to one of its channels less than 23 hours from its time is refused (DuplicatePost), as a request made twice by mistake would be, unless it says `allowDuplicate: true`; scheduling a draft is not checked. It answers as soon as the post is made, while it publishes, unless `wait` says to wait for the outcome: up to that many seconds (60 at most) for a post that goes out now, the answer is then the post once every channel has its result (`status` `finished`, with its `outcome`, each target `published` with its `permalink` or `failed` with its `failureReason`), or the post as it stands when the time runs out, some targets still `pending` or `publishing`: it goes on publishing, and `GET …/posts/{postId}/outcome` waits for the rest. The answer is 201 either way: the post was made. `shortenLinks: true` sends its links shortened where the server has short links (`links.status`), `false` as written; left out, the post takes the workspace's default (`byDefault`) when it is made, and keeps it. Needs post:schedule and channel:read, and media:read when it shows media; an OAuth client needs the scope workspace:publish.
     *
     * Example:
     * ```php
     * $client->posts->create(
     *     new NewPost([
     *         'channelIds' => [
     *             '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
     *             '019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45',
     *         ],
     *         'content' => new PostContent([
     *             'followUps' => [
     *                 new PostPart([
     *                     'delaySeconds' => 1,
     *                     'media' => [
     *                         new MediaAttachment([
     *                             'altText' => 'altText',
     *                             'mediaId' => 'mediaId',
     *                         ]),
     *                     ],
     *                     'overrides' => [
     *                         new TextOverride([
     *                             'channelId' => 'channelId',
     *                             'text' => 'text',
     *                         ]),
     *                     ],
     *                     'text' => 'text',
     *                 ]),
     *             ],
     *             'media' => [
     *                 new MediaAttachment([
     *                     'altText' => 'A cup of coffee on a wooden counter',
     *                     'mediaId' => '019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01',
     *                 ]),
     *             ],
     *             'overrides' => [
     *                 new TextOverride([
     *                     'channelId' => 'channelId',
     *                     'text' => 'text',
     *                 ]),
     *             ],
     *             'text' => 'Our winter blend is back on Friday. Come early for a free tasting! #coffee',
     *         ]),
     *         'tagIds' => [
     *             '019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03',
     *         ],
     *         'when' => PostTiming::at(new PostTimingAt([
     *             'at' => new DateTime('2024-01-15T09:30:00Z'),
     *             'timeZone' => 'timeZone',
     *         ])),
     *     ]),
     * );
     * ```
     *
     * @param NewPost $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function create(NewPost $request, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        $query = [];
        if ($request->wait != null) {
            $query['wait'] = $request->wait;
        }
        $headers = [];
        if ($request->idempotencyKey != null) {
            $headers['idempotency-key'] = $request->idempotencyKey;
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts",
                    method: HttpMethod::POST,
                    headers: $headers,
                    query: $query,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Creates and sends up to 50 posts in one request, each as `create` would: one post per item, each with its own channels, content, options and time, so the same content at several times, or at a time of its own on each channel, is several items. Items are taken in order, one at a time, each on its own: one refused keeps none of the others from being made, and nothing is undone. The answer is 200 whenever the request itself was read, even if every item was refused: `items` says, for each by its place in the request, `created` with its post, or `refused` with what `create` would have answered for it alone (its content's violations, unknown channels or media, a time gone by, the plan's limit, a duplicate). A request that cannot be read at all (malformed, no item, more than 50) is 400, and makes nothing. The plan's limits hold across the request: once the month has no room, the items left are refused. Each item is checked against the posts made before it, the request's earlier items included, for the same content on the same channel (DuplicatePost). An `Idempotency-Key` header makes the whole request safe to send again within 24 hours: each item is kept under the key and its place, so the same request sent again answers the posts it made (`replayed`), makes those that were not made the first time if they now can be, and an item that changed under the same key is refused (IdempotencyKeyReused). An item's own `idempotencyKey` is used instead of the header's for that item. Needs post:schedule and channel:read, and media:read for the items that show media; an OAuth client needs the scope workspace:publish.
     *
     * Example:
     * ```php
     * $client->posts->bulk(
     *     new BulkPosts([
     *         'posts' => [
     *             new BulkPost([
     *                 'channelIds' => [
     *                     '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
     *                     '019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45',
     *                 ],
     *                 'content' => new PostContent([
     *                     'followUps' => [
     *                         new PostPart([
     *                             'delaySeconds' => 1,
     *                             'media' => [
     *                                 new MediaAttachment([
     *                                     'altText' => 'altText',
     *                                     'mediaId' => 'mediaId',
     *                                 ]),
     *                             ],
     *                             'overrides' => [
     *                                 new TextOverride([
     *                                     'channelId' => 'channelId',
     *                                     'text' => 'text',
     *                                 ]),
     *                             ],
     *                             'text' => 'text',
     *                         ]),
     *                     ],
     *                     'media' => [
     *                         new MediaAttachment([
     *                             'altText' => 'A cup of coffee on a wooden counter',
     *                             'mediaId' => '019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01',
     *                         ]),
     *                     ],
     *                     'overrides' => [
     *                         new TextOverride([
     *                             'channelId' => 'channelId',
     *                             'text' => 'text',
     *                         ]),
     *                     ],
     *                     'text' => 'Our winter blend is back on Friday. Come early for a free tasting! #coffee',
     *                 ]),
     *                 'tagIds' => [
     *                     '019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03',
     *                 ],
     *                 'when' => PostTiming::at(new PostTimingAt([
     *                     'at' => new DateTime('2024-01-15T09:30:00Z'),
     *                     'timeZone' => 'timeZone',
     *                 ])),
     *                 'idempotencyKey' => 'winter-blend-friday',
     *             ]),
     *             new BulkPost([
     *                 'channelIds' => [
     *                     '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
     *                     '019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45',
     *                 ],
     *                 'content' => new PostContent([
     *                     'followUps' => [
     *                         new PostPart([
     *                             'delaySeconds' => 1,
     *                             'media' => [
     *                                 new MediaAttachment([
     *                                     'altText' => 'altText',
     *                                     'mediaId' => 'mediaId',
     *                                 ]),
     *                             ],
     *                             'overrides' => [
     *                                 new TextOverride([
     *                                     'channelId' => 'channelId',
     *                                     'text' => 'text',
     *                                 ]),
     *                             ],
     *                             'text' => 'text',
     *                         ]),
     *                     ],
     *                     'media' => [
     *                         new MediaAttachment([
     *                             'altText' => 'A cup of coffee on a wooden counter',
     *                             'mediaId' => '019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01',
     *                         ]),
     *                     ],
     *                     'overrides' => [
     *                         new TextOverride([
     *                             'channelId' => 'channelId',
     *                             'text' => 'text',
     *                         ]),
     *                     ],
     *                     'text' => 'Our winter blend is back on Friday. Come early for a free tasting! #coffee',
     *                 ]),
     *                 'tagIds' => [
     *                     '019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03',
     *                 ],
     *                 'when' => PostTiming::at(new PostTimingAt([
     *                     'at' => new DateTime('2024-01-15T09:30:00Z'),
     *                     'timeZone' => 'timeZone',
     *                 ])),
     *                 'idempotencyKey' => 'winter-blend-saturday',
     *             ]),
     *         ],
     *     ]),
     * );
     * ```
     *
     * @param BulkPosts $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?BulkResult
     * @throws PealException
     * @throws PealApiException
     */
    public function bulk(BulkPosts $request, ?array $options = null): ?BulkResult
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        $headers = [];
        if ($request->idempotencyKey != null) {
            $headers['idempotency-key'] = $request->idempotencyKey;
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/bulk",
                    method: HttpMethod::POST,
                    headers: $headers,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return BulkResult::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Creates and sends the posts a CSV file lists, one per row, at most 100 rows under its first line, which names the columns, in any order: `text` and `channels` (channel ids separated by spaces, commas or semicolons) are required columns, `at` too (`now`, an instant with its offset such as 2026-11-20T09:00:00Z, or a local time without one such as 2026-11-20 10:00, read in the row's `time_zone`, an IANA zone, UTC if left out); `media` (ids of ready media of the workspace), `allow_duplicate` (`true` or `false`) and `idempotency_key` are optional. Cells follow RFC 4180, strictly: a cell with a comma, a quote or a line break is written between double quotes, a quote inside it doubled; a quote anywhere else is ImportUnreadable (`strayQuote`). Blank lines are no rows. The file is checked first, every row, as `validate` checks a post and as the file it is (a row an earlier row leaves no room for in its month, one that repeats an earlier row's content near its time, and one that carries an earlier row's key with another post are refused; a row with more or fewer cells than the first line names is unreadable, never guessed); unless every row is valid, nothing is made, and `rows` says which are `valid`, `refused` (with what `create` would have answered) or `unreadable` (with the cells at fault). `dryRun` stops there even when every row is valid. Otherwise the rows are then made in order as `bulk` makes its items, each `created` or, when something changed since the check or a row repeats an earlier one, `refused`. The answer is 200 once the file was read; a file that cannot be read at all is ImportUnreadable. An `Idempotency-Key` header works as on `bulk`, by row. A file has no column for short links: each post takes the workspace's default (`links.status`'s `byDefault`). Needs post:schedule, post:read and channel:read, and media:read for rows with media; an OAuth client needs the scope workspace:publish.
     *
     * Example:
     * ```php
     * $client->posts->import(
     *     new PostImport([
     *         'csv' => <<<'EOT'
     * text,channels,at,time_zone
     * "Winter blend is back, come early!",019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34,2026-11-20 09:00,Europe/London
     *
     * EOT,
     *         'dryRun' => true,
     *     ]),
     * );
     * ```
     *
     * @param PostImport $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?ImportResult
     * @throws PealException
     * @throws PealApiException
     */
    public function import(PostImport $request, ?array $options = null): ?ImportResult
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        $headers = [];
        if ($request->idempotencyKey != null) {
            $headers['idempotency-key'] = $request->idempotencyKey;
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/import",
                    method: HttpMethod::POST,
                    headers: $headers,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return ImportResult::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Checks a post without making it, and changes nothing: send what `create` takes, or a draft (no `when`). It answers 200 whether or not the post would go through, with `valid` and everything that would refuse it, all at once: per channel, the text the channel receives, counted as its platform counts it against each of its limits, its hashtags, mentions, links and media, and every violation of the platform's rules (text, media formats, sizes, counts and durations, options) and of the account's own where its platform tells them; the channels and media that are not the workspace's; and, when `when` is given, whether the time can be kept (for `queue`, the slot it would take now, `queueSlot`, or why there is none, `queueNoRoom`: QueueNotFound when the queue is not the workspace's), whether the workspace's plan has room, and the channels that already have the same content from another post (`duplicates`, as DuplicatePost tells them; none with `allowDuplicate`). A post that is valid now can still be refused later: a channel disconnected, a plan's month filled meanwhile. Needs post:read and channel:read, and media:read when it shows media.
     *
     * Example:
     * ```php
     * $client->posts->validate(
     *     new PostToValidate([
     *         'channelIds' => [
     *             '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
     *             '019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45',
     *         ],
     *         'content' => new PostContent([
     *             'followUps' => [
     *                 new PostPart([
     *                     'delaySeconds' => 1,
     *                     'media' => [
     *                         new MediaAttachment([
     *                             'altText' => 'altText',
     *                             'mediaId' => 'mediaId',
     *                         ]),
     *                     ],
     *                     'overrides' => [
     *                         new TextOverride([
     *                             'channelId' => 'channelId',
     *                             'text' => 'text',
     *                         ]),
     *                     ],
     *                     'text' => 'text',
     *                 ]),
     *             ],
     *             'media' => [
     *                 new MediaAttachment([
     *                     'altText' => 'A cup of coffee on a wooden counter',
     *                     'mediaId' => '019a6c90-1a2b-7c3d-8e4f-5a6b7c8d9e01',
     *                 ]),
     *             ],
     *             'overrides' => [
     *                 new TextOverride([
     *                     'channelId' => 'channelId',
     *                     'text' => 'text',
     *                 ]),
     *             ],
     *             'text' => 'Our winter blend is back on Friday. Come early for a free tasting! #coffee',
     *         ]),
     *         'when' => PostTiming::at(new PostTimingAt([
     *             'at' => new DateTime('2024-01-15T09:30:00Z'),
     *             'timeZone' => 'timeZone',
     *         ])),
     *     ]),
     * );
     * ```
     *
     * @param PostToValidate $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?PostValidation
     * @throws PealException
     * @throws PealApiException
     */
    public function validate(PostToValidate $request, ?array $options = null): ?PostValidation
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/validate",
                    method: HttpMethod::POST,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return PostValidation::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Answers with a post of the workspace. Needs post:read.
     *
     * Example:
     * ```php
     * $client->posts->get(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function get(string $postId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}",
                    method: HttpMethod::GET,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Replaces a draft's content, channels and options: options left out are removed. Its tags are replaced by `tagIds` when given, and kept otherwise. A post that is no longer a draft is a conflict. Needs post:update, channel:read, and media:read when it shows media.
     *
     * Example:
     * ```php
     * $client->posts->update(
     *     'postId',
     *     new UpdatePostsRequest([
     *         'body' => new PostDraft([
     *             'channelIds' => [
     *                 '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
     *             ],
     *             'content' => new PostContent([
     *                 'followUps' => [
     *                     new PostPart([
     *                         'delaySeconds' => 1,
     *                         'media' => [
     *                             new MediaAttachment([
     *                                 'altText' => 'altText',
     *                                 'mediaId' => 'mediaId',
     *                             ]),
     *                         ],
     *                         'overrides' => [
     *                             new TextOverride([
     *                                 'channelId' => 'channelId',
     *                                 'text' => 'text',
     *                             ]),
     *                         ],
     *                         'text' => 'text',
     *                     ]),
     *                 ],
     *                 'media' => [
     *                     new MediaAttachment([
     *                         'altText' => 'altText',
     *                         'mediaId' => 'mediaId',
     *                     ]),
     *                 ],
     *                 'overrides' => [
     *                     new TextOverride([
     *                         'channelId' => 'channelId',
     *                         'text' => 'text',
     *                     ]),
     *                 ],
     *                 'text' => 'Draft: our opening hours over the holidays.',
     *             ]),
     *         ]),
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param UpdatePostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function update(string $postId, UpdatePostsRequest $request, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}",
                    method: HttpMethod::PUT,
                    body: $request->body,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Answers with a post once it has gone out: it waits up to `wait` seconds (60 at most; none unless given) until every channel has its result, and answers the post then (`status` `finished`), or as it stands when the time runs out, which a client asks again. A draft, a cancelled post and a post scheduled for later than the wait are answered at once. Waiting changes nothing and holds nothing: the post publishes in its own job either way. Needs post:read.
     *
     * Example:
     * ```php
     * $client->posts->outcome(
     *     'postId',
     *     new OutcomePostsRequest([]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param OutcomePostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function outcome(string $postId, OutcomePostsRequest $request = new OutcomePostsRequest(), ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $query = [];
        if ($request->wait != null) {
            $query['wait'] = $request->wait;
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/outcome",
                    method: HttpMethod::GET,
                    query: $query,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Lists every attempt Peal made at publishing the post, by channel, round and attempt, with how each ended. An attempt still in progress is not listed yet. Needs post:read.
     *
     * Example:
     * ```php
     * $client->posts->attempts(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?array<PublicationAttempt>
     * @throws PealException
     * @throws PealApiException
     */
    public function attempts(string $postId, ?array $options = null): ?array
    {
        $options = array_merge($this->options, $options ?? []);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/attempts",
                    method: HttpMethod::GET,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return JsonDecoder::decodeArray($json, [PublicationAttempt::class]); // @phpstan-ignore-line
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Files a post under these tags of the workspace, 10 at most, instead of those it had; an empty list takes them all off. Tags say nothing to the platforms, so a post takes them whatever its status, sent or not. Needs post:update.
     *
     * Example:
     * ```php
     * $client->posts->setTags(
     *     'postId',
     *     new PostTags([
     *         'tagIds' => [
     *             '019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03',
     *         ],
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param PostTags $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function setTags(string $postId, PostTags $request, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/tags",
                    method: HttpMethod::PUT,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Makes a new draft that says what the post says, whatever the post's status: its text, its media, its channels with their text and options, and its tags. What the workspace no longer has is left out rather than refused: a channel disconnected since, with the text the post had there, media deleted since, a tag deleted since. The copy has no time, and its author is whoever asked; the post itself is not changed. Needs post:read and post:create, and channel:read.
     *
     * Example:
     * ```php
     * $client->posts->duplicate(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function duplicate(string $postId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/duplicate",
                    method: HttpMethod::POST,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Schedules a draft on some of the workspace's channels at an instant, kept with the IANA time zone it was chosen in. The content must fit each platform's rules, its media included: file types, sizes, durations, dimensions, alt text, how many videos, and whether images and videos go together. A channel whose platform takes options needs those it requires, as the draft gives them on that channel: a channel the draft was not for has none yet. A time up to a minute ago publishes now. On a server that bills, the posts going out in that month (UTC) must fit the workspace's plan (PlanLimitReached). Where the workspace asks for an approval of this post (its approval policy), the post is not scheduled: it answers with the status `awaitingApproval`, keeps its time, and goes out only once approved; contributors may then ask too, with post:create. Needs post:schedule and channel:read, and media:read when it shows media.
     *
     * Example:
     * ```php
     * $client->posts->schedule(
     *     'postId',
     *     new SchedulePost([
     *         'at' => new DateTime('2026-11-20T09:00:00Z'),
     *         'channelIds' => [
     *             '019a3b7f-2d4e-7f10-8a6b-5c9d0e1f2a34',
     *             '019a3b80-6e1f-7a22-9b7c-6d0e1f2a3b45',
     *         ],
     *         'timeZone' => 'Europe/London',
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param SchedulePost $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function schedule(string $postId, SchedulePost $request, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/schedule",
                    method: HttpMethod::POST,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Moves a scheduled post, or one awaiting approval, to another instant, or schedules a draft on the channels it has. A post that needs an approval it does not have waits for it (`awaitingApproval`). Moved to another month, or scheduled, it must fit that month's posts in the workspace's plan (PlanLimitReached). Needs post:schedule, and channel:read for a draft.
     *
     * Example:
     * ```php
     * $client->posts->reschedule(
     *     'postId',
     *     new ReschedulePostsRequest([
     *         'body' => new PostSchedule([
     *             'at' => new DateTime('2026-11-20T09:00:00Z'),
     *             'timeZone' => 'Europe/London',
     *         ]),
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ReschedulePostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function reschedule(string $postId, ReschedulePostsRequest $request, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/reschedule",
                    method: HttpMethod::POST,
                    body: $request->body,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Puts a post on the next free slot of a queue (`queueId`, or the workspace's default queue), decided when the request is received so that posts added together never take the same slot. A draft is scheduled there as `schedule` schedules it, on `channelIds` when given, on the channels it has otherwise, or, when it has none, where the same content sent with `when: queue` would go: the queue's connected channels and its channel set's, with the options the set keeps and the channels' default options; a channel of either that is no longer connected is left out and told in `warnings` (`queueChannelsDropped`, `channelsDropped`), and none left is UnknownChannels; a scheduled post, or one awaiting approval, is moved there as `reschedule` moves it, on the channels it has. Every rule of scheduling applies at that time, the approval gate and the plan's room in the slot's month included (PlanLimitReached, never a later month). A queue without a free slot within 366 days is QueueHasNoRoom, and nothing is changed. Needs post:schedule and channel:read.
     *
     * Example:
     * ```php
     * $client->posts->enqueue(
     *     'postId',
     *     new QueuePost([
     *         'queueId' => '019a5a12-3b4c-7d5e-8f60-7a8b9c0d1e2f',
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param QueuePost $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function enqueue(string $postId, QueuePost $request = new QueuePost(), ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/queue",
                    method: HttpMethod::POST,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Takes a scheduled post back to draft, so its text and media can change: it goes out at no time until it is scheduled again. A post already publishing is a conflict. Needs post:schedule.
     *
     * Example:
     * ```php
     * $client->posts->unschedule(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function unschedule(string $postId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/unschedule",
                    method: HttpMethod::POST,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Sends the post again, now, on one channel where it failed or is unconfirmed: a new round, with its own attempts. Check the platform first when it is unconfirmed, as it may be live already. A post of several parts goes on from the part after the last that is live; one failed as `partsNotSent` is refused (TargetStatusConflict), as Peal has no post to send the rest under: a part found by hand has no id, or the part to reply to is gone. Needs post:schedule.
     *
     * Example:
     * ```php
     * $client->posts->repost(
     *     'postId',
     *     'targetId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param string $targetId The id of the post's target on one channel, from the post's `targets`.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function repost(string $postId, string $targetId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/targets/{$targetId}/repost",
                    method: HttpMethod::POST,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Takes one channel off a post that waits for its time (scheduled, or awaiting approval): it goes out on its other channels, at its time, and never on this one, whose target is `cancelled` with `dropped`, and the texts and media its parts had there go with it. The post keeps its time and its queue slot. A channel already taken off answers the post as it is, so sending the request again is safe. Refused for a post that is publishing or done, or a draft, whose channels change with an update (PostStatusConflict), for a channel cancelled with its post (TargetStatusConflict), and for the last channel the post still goes out on (LastTargetLeft: cancel the post instead). It is an edit of the post: when your posts need an approval, the approval given no longer covers it, and it waits for one again; a post awaiting approval keeps its request, which covers what it now is. A post taken back to draft keeps the channels it still had. Webhooks hear `post.cancelled` naming this channel alone. Needs post:schedule, or, for a post awaiting approval, leave to ask for posts to go out.
     *
     * Example:
     * ```php
     * $client->posts->removeTarget(
     *     'postId',
     *     'targetId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param string $targetId The id of the post's target on one channel, from the post's `targets`.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function removeTarget(string $postId, string $targetId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/targets/{$targetId}",
                    method: HttpMethod::DELETE,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Says what you found on the platform for a post unconfirmed on one channel: `published`, with its address if you have it, or `notPublished`, which fails it there so it can be reposted. Its notifications are marked read. Needs post:schedule.
     *
     * Example:
     * ```php
     * $client->posts->confirm(
     *     'postId',
     *     'targetId',
     *     new ConfirmPostsRequest([
     *         'body' => TargetConfirmation::published(new TargetConfirmationPublished([
     *             'permalink' => null,
     *         ])),
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param string $targetId The id of the post's target on one channel, from the post's `targets`.
     * @param ConfirmPostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function confirm(string $postId, string $targetId, ConfirmPostsRequest $request, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/targets/{$targetId}/confirm",
                    method: HttpMethod::POST,
                    body: $request->body,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Publishes the post on one channel without the parts that did not go out after its first: a first comment the platform refused, or the rest of a thread. The target must be failed or unconfirmed with its first part live (`parts.live`); it becomes `published`, as that part, with `partsLeftOut`, and the post's outcome follows. Its notifications are marked read. Anything else is TargetStatusConflict. Needs post:schedule.
     *
     * Example:
     * ```php
     * $client->posts->leaveOutRest(
     *     'postId',
     *     'targetId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param string $targetId The id of the post's target on one channel, from the post's `targets`.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function leaveOutRest(string $postId, string $targetId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/targets/{$targetId}/leave-out-rest",
                    method: HttpMethod::POST,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Deletes the post from one channel's platform, for everyone: every part of a thread, the last first, so a deletion that stops midway leaves a shorter thread that still reads from its start. It cannot be undone from Peal. The request is accepted (202) and a job deletes it, one call at a time with the channel's other calls; a part the platform no longer has counts as deleted (`alreadyGone`), and a call that fails is tried again (as long as the platform asks to wait, and five more times while it cannot be reached), after which the change is `failed` with its `code` and asking again deletes the parts left. `wait` waits up to that many seconds (60 at most) for the change to end, and answers it as it then stands. Once done, the target keeps the status `published` with its `removedAt` (the month's count and the usage stay, as the post did go out), analytics stops reading it and keeps what it read, and the inbox stops reading its comments and keeps those it has. Refused (LivePostNotChangeable) before anything is called where it is not live there, was deleted already, Peal has no id for a part of it, the platform does not let Peal delete it (the capabilities' `livePost` say so beforehand), another change of it is pending, the channel cannot be used, or a boost that is not over shows it. Webhooks hear `post.unpublished` or `post.unpublish_failed`. Needs post:publish; an OAuth client needs the scope workspace:publish.
     *
     * Example:
     * ```php
     * $client->posts->unpublishTarget(
     *     'postId',
     *     'targetId',
     *     new UnpublishTargetPostsRequest([]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param string $targetId The id of the post's target on one channel, from the post's `targets`.
     * @param UnpublishTargetPostsRequest $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?LivePostChange
     * @throws PealException
     * @throws PealApiException
     */
    public function unpublishTarget(string $postId, string $targetId, UnpublishTargetPostsRequest $request = new UnpublishTargetPostsRequest(), ?array $options = null): ?LivePostChange
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        $query = [];
        if ($request->wait != null) {
            $query['wait'] = $request->wait;
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/targets/{$targetId}/unpublish",
                    method: HttpMethod::POST,
                    query: $query,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return LivePostChange::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Replaces the text of one part of the post (`part`, from 0, the post itself by default) on one channel's platform, for everyone: only the text changes, never the media, the options or the time. The change is public at once. Peal edits on Mastodon and Google Business Profile; the capabilities' `livePost.edit` say where, and `editBlockedBy` why not elsewhere. The text is checked as that channel's text is when a post is scheduled (PostContentInvalid, a Mastodon content warning counted), and must not be empty. The request is accepted (202) and a job makes the edit, one call at a time with the channel's other calls; a call that fails is tried again as a deletion is, after which the change is `failed` with its `code` (`postGone` when the platform no longer has the post, `pollNotEditable` for a Mastodon post with a poll, which the edit would remove, `permissionDenied` for a Mastodon channel to reconnect) and may be asked again. `wait` waits up to that many seconds (60 at most) for it to end. Once done, the text is that part's own text on that channel in Peal (the other channels keep theirs), the target has its `editedAt`, and Peal keeps no earlier text. Refused (LivePostNotChangeable) before anything is called where it is not live there, was deleted, Peal has no id for that part, the platform does not let Peal edit it, another change of it is pending, the channel cannot be used, or your posts need an approval (`approvalRequired`: an approver makes the edit). Webhooks hear `post.edited` or `post.edit_failed`. Needs post:publish; an OAuth client needs the scope workspace:publish.
     *
     * Example:
     * ```php
     * $client->posts->editTarget(
     *     'postId',
     *     'targetId',
     *     new LivePostEdit([
     *         'part' => 0,
     *         'text' => 'Our winter blend is back on Friday. Free tasting from 8am! #coffee',
     *     ]),
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param string $targetId The id of the post's target on one channel, from the post's `targets`.
     * @param LivePostEdit $request
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?LivePostChange
     * @throws PealException
     * @throws PealApiException
     */
    public function editTarget(string $postId, string $targetId, LivePostEdit $request, ?array $options = null): ?LivePostChange
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        $query = [];
        if ($request->wait != null) {
            $query['wait'] = $request->wait;
        }
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/targets/{$targetId}/edit",
                    method: HttpMethod::POST,
                    query: $query,
                    body: $request,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return LivePostChange::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Deletes the post from every channel's platform where it can be, as unpublishing it on each channel does, and answers the change made on each (`changes`) and, beside them, why it could not be on the others (`refused`, each with the target and the reason LivePostNotChangeable gives): one channel that cannot never fails the whole request. It cannot be undone from Peal. Needs post:publish; an OAuth client needs the scope workspace:publish.
     *
     * Example:
     * ```php
     * $client->posts->unpublish(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?PostUnpublish
     * @throws PealException
     * @throws PealApiException
     */
    public function unpublish(string $postId, ?array $options = null): ?PostUnpublish
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/unpublish",
                    method: HttpMethod::POST,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return PostUnpublish::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Lists the changes asked of the post once it was live (deleting it from a channel's platform, or editing its text there), newest first, each with its `kind` and where it stands: `pending`, `done` or `failed` with its `code`. Needs post:read.
     *
     * Example:
     * ```php
     * $client->posts->changes(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?LivePostChanges
     * @throws PealException
     * @throws PealApiException
     */
    public function changes(string $postId, ?array $options = null): ?LivePostChanges
    {
        $options = array_merge($this->options, $options ?? []);
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/changes",
                    method: HttpMethod::GET,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return LivePostChanges::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }

    /**
     * Cancels a draft, a scheduled post or one awaiting approval. A post already publishing finishes with what its channels did: those not yet sent are cancelled. Needs post:schedule.
     *
     * Example:
     * ```php
     * $client->posts->cancel(
     *     'postId',
     * );
     * ```
     *
     * @param string $postId The post's id, as `posts.list` answers it.
     * @param ?array{
     *   baseUrl?: string,
     *   maxRetries?: int,
     *   timeout?: float,
     *   headers?: array<string, string>,
     *   queryParameters?: array<string, mixed>,
     *   bodyProperties?: array<string, mixed>,
     * } $options
     * @return ?Post
     * @throws PealException
     * @throws PealApiException
     */
    public function cancel(string $postId, ?array $options = null): ?Post
    {
        $options = array_merge($this->options, $options ?? []);
        $options['maxRetries'] = 0;
        try {
            $response = $this->client->sendRequest(
                new JsonApiRequest(
                    baseUrl: $options['baseUrl'] ?? $this->client->options['baseUrl'] ?? Environments::Default_->value,
                    path: "api/v1/posts/{$postId}/cancel",
                    method: HttpMethod::POST,
                ),
                $options,
            );
            $statusCode = $response->getStatusCode();
            if ($statusCode >= 200 && $statusCode < 400) {
                $json = $response->getBody()->getContents();
                if (empty($json)) {
                    return null;
                }
                return Post::fromJson($json);
            }
        } catch (JsonException $e) {
            throw new PealException(message: "Failed to deserialize response: {$e->getMessage()}", previous: $e);
        } catch (ClientExceptionInterface $e) {
            throw new PealException(message: $e->getMessage(), previous: $e);
        }
        throw new PealApiException(
            message: 'API request failed',
            statusCode: $statusCode,
            body: $response->getBody()->getContents(),
        );
    }
}
