using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ListPostsRequest
{
    /// <summary>
    /// Only the posts this user created, by the user's id.
    /// </summary>
    [JsonIgnore]
    public string? AuthorId { get; set; }

    /// <summary>
    /// Only the posts with a target on this channel. The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public string? ChannelId { get; set; }

    /// <summary>
    /// Only the posts created this way: `web`, `apiKey` or `application`.
    /// </summary>
    [JsonIgnore]
    public PostOriginVia? CreatedVia { get; set; }

    /// <summary>
    /// Where the page starts: the `nextCursor` of the page before, sent with the same filters and sort. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// Only the posts scheduled at or after this instant, in UTC (ISO 8601). Leaves out posts without a time.
    /// </summary>
    [JsonIgnore]
    public DateTime? From { get; set; }

    /// <summary>
    /// How many posts to answer, from 1 to 100. 20 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only the finished posts that ended this way.
    /// </summary>
    [JsonIgnore]
    public PostOutcome? Outcome { get; set; }

    /// <summary>
    /// Only the posts with a target on a connected channel of this platform.
    /// </summary>
    [JsonIgnore]
    public Platform? Platform { get; set; }

    /// <summary>
    /// Only the posts this queue placed, by the queue's id.
    /// </summary>
    [JsonIgnore]
    public string? QueueId { get; set; }

    /// <summary>
    /// Only the posts this recycling rule made, by the rule's id.
    /// </summary>
    [JsonIgnore]
    public string? RecyclingId { get; set; }

    /// <summary>
    /// `true`: only the posts Peal deleted from at least one channel's platform. `false`: only the posts deleted from none.
    /// </summary>
    [JsonIgnore]
    public ListPostsRequestRemoved? Removed { get; set; }

    /// <summary>
    /// How the posts are ordered. `createdDesc` when left out.
    /// </summary>
    [JsonIgnore]
    public PostSort? Sort { get; set; }

    /// <summary>
    /// Only the posts in this status.
    /// </summary>
    [JsonIgnore]
    public PostStatus? Status { get; set; }

    /// <summary>
    /// Only the posts filed under this tag, by the tag's id, as `posts.tags.list` answers it.
    /// </summary>
    [JsonIgnore]
    public string? TagId { get; set; }

    /// <summary>
    /// Only the posts scheduled before this instant, excluded, in UTC (ISO 8601). Leaves out posts without a time.
    /// </summary>
    [JsonIgnore]
    public DateTime? To { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
