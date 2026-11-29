using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post of the workspace: what it says, when it goes out, and where it stands on each of its channels.
/// </summary>
[Serializable]
public record Post : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the user who created it. Null when an API key did.
    /// </summary>
    [JsonPropertyName("authorId")]
    public string? AuthorId { get; set; }

    /// <summary>
    /// What it says.
    /// </summary>
    [JsonPropertyName("content")]
    public required PostContent Content { get; set; }

    /// <summary>
    /// How it was created. Null on a post from before Peal kept this.
    /// </summary>
    [JsonPropertyName("createdVia")]
    public PostOrigin? CreatedVia { get; set; }

    /// <summary>
    /// The post's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Its place among the posts of the recycling rule that made it, the source post being the first. Null unless a recycling rule made it.
    /// </summary>
    [JsonPropertyName("occurrence")]
    public int? Occurrence { get; set; }

    /// <summary>
    /// How it ended. Null until its status is `finished`.
    /// </summary>
    [JsonPropertyName("outcome")]
    public PostOutcome? Outcome { get; set; }

    /// <summary>
    /// The id of the queue that gave it its time. Null for a time chosen by hand, and once that queue is deleted. A post moved by hand keeps it, and holds the queue's slot only while it is on that slot's instant.
    /// </summary>
    [JsonPropertyName("queueId")]
    public string? QueueId { get; set; }

    /// <summary>
    /// The id of the recycling rule that made it. Null for any other post.
    /// </summary>
    [JsonPropertyName("recyclingId")]
    public string? RecyclingId { get; set; }

    /// <summary>
    /// When it goes out. Null on a draft. A cancelled post keeps the time it had.
    /// </summary>
    [JsonPropertyName("schedule")]
    public PostSchedule? Schedule { get; set; }

    /// <summary>
    /// The id of the user who last scheduled or moved it. Null on a draft, when an API key did, or on a post from before Peal kept this.
    /// </summary>
    [JsonPropertyName("scheduledBy")]
    public string? ScheduledBy { get; set; }

    /// <summary>
    /// How it was last scheduled or moved. Null on a draft, or on a post from before Peal kept this.
    /// </summary>
    [JsonPropertyName("scheduledVia")]
    public PostOrigin? ScheduledVia { get; set; }

    /// <summary>
    /// Whether its links go out shortened, where the server has short links: as its request said, or else the workspace's default when it was made.
    /// </summary>
    [JsonPropertyName("shortenLinks")]
    public required bool ShortenLinks { get; set; }

    /// <summary>
    /// Where the post is in its life.
    /// </summary>
    [JsonPropertyName("status")]
    public required PostStatus Status { get; set; }

    /// <summary>
    /// The ids of the workspace's tags it is filed under, as `posts.tags.list` answers them.
    /// </summary>
    [JsonPropertyName("tagIds")]
    public IEnumerable<string> TagIds { get; set; } = new List<string>();

    /// <summary>
    /// One per channel it goes to, oldest first.
    /// </summary>
    [JsonPropertyName("targets")]
    public IEnumerable<PostTarget> Targets { get; set; } = new List<PostTarget>();

    /// <summary>
    /// What the request that made it should know of, on that request's answer only, such as channels of a set it named that are no longer connected, which the post was made without. Left out when there is nothing to say.
    /// </summary>
    [JsonPropertyName("warnings")]
    public IEnumerable<PostWarning>? Warnings { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
