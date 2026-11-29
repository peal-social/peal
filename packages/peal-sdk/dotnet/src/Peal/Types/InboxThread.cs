using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The comments under one post that went live on one channel.
/// </summary>
[Serializable]
public record InboxThread : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel the post went live on.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// Why Peal no longer reads the thread's comments. Null while it reads them.
    /// </summary>
    [JsonPropertyName("collectionEnded")]
    public InboxCollectionEnd? CollectionEnded { get; set; }

    /// <summary>
    /// How many of the thread's comments the platform still shows.
    /// </summary>
    [JsonPropertyName("comments")]
    public required int Comments { get; set; }

    /// <summary>
    /// The thread's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// When Peal last read the thread's comments, in UTC (ISO 8601). Null before the first read.
    /// </summary>
    [JsonPropertyName("lastCollectedAt")]
    public DateTime? LastCollectedAt { get; set; }

    /// <summary>
    /// When the latest comment the platform still shows was written, in UTC (ISO 8601). Null when there is none.
    /// </summary>
    [JsonPropertyName("lastCommentAt")]
    public DateTime? LastCommentAt { get; set; }

    /// <summary>
    /// The post's address on the platform. Null when Peal does not know it.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// The id of the post.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// When the post went live on the channel, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("publishedAt")]
    public required DateTime PublishedAt { get; set; }

    /// <summary>
    /// The id of the post's target on that channel, as the posts API lists it.
    /// </summary>
    [JsonPropertyName("targetId")]
    public required string TargetId { get; set; }

    /// <summary>
    /// How many of the thread's comments wait for an answer.
    /// </summary>
    [JsonPropertyName("unanswered")]
    public required int Unanswered { get; set; }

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
