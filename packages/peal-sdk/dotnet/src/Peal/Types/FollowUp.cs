using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a follow-up rule armed on one channel a post went out on, and what became of it.
/// </summary>
[Serializable]
public record FollowUp : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When it was armed, in UTC (ISO 8601): when its post went live on the channel, or when its rule started.
    /// </summary>
    [JsonPropertyName("armedAt")]
    public required DateTime ArmedAt { get; set; }

    /// <summary>
    /// The id of the channel it acts on.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The follow-up's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Whether it comments or reposts.
    /// </summary>
    [JsonPropertyName("kind")]
    public required FollowUpKind Kind { get; set; }

    /// <summary>
    /// The likes analytics counted when the threshold was reached; null before.
    /// </summary>
    [JsonPropertyName("likes")]
    public int? Likes { get; set; }

    /// <summary>
    /// When it is tried next, in UTC (ISO 8601), once it was put off: by the platform (unreachable, or slowing the account down), or by Peal, as its rule could not act when it was to go. Nothing goes out before then. Null unless armed and put off.
    /// </summary>
    [JsonPropertyName("notBefore")]
    public DateTime? NotBefore { get; set; }

    /// <summary>
    /// The comment's or the repost's public address, once sent, when the platform gives one; null otherwise.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// The platform's id of the comment or the repost, once sent; null before.
    /// </summary>
    [JsonPropertyName("platformPostId")]
    public string? PlatformPostId { get; set; }

    /// <summary>
    /// The id of the post it follows up.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// Why it failed (the platform's or Peal's code), was not confirmed, expired or was cancelled; null otherwise. An expiry says `belowThreshold`, `paused`, `notApproved`, `dailyLimit`, `windowEnded` (the platform put it off until its window ended) or `notGranted` (its channel was never connected again).
    /// </summary>
    [JsonPropertyName("reason")]
    public string? Reason { get; set; }

    /// <summary>
    /// When it went out, in UTC (ISO 8601); null unless sent.
    /// </summary>
    [JsonPropertyName("sentAt")]
    public DateTime? SentAt { get; set; }

    /// <summary>
    /// Where the follow-up is.
    /// </summary>
    [JsonPropertyName("status")]
    public required FollowUpStatus Status { get; set; }

    /// <summary>
    /// The id of the post's target on the channel: the post's publication there.
    /// </summary>
    [JsonPropertyName("targetId")]
    public required string TargetId { get; set; }

    /// <summary>
    /// When the likes threshold was reached, in UTC (ISO 8601); null before.
    /// </summary>
    [JsonPropertyName("triggeredAt")]
    public DateTime? TriggeredAt { get; set; }

    /// <summary>
    /// Until when it waits for the threshold, or for its channel to carry it, in UTC (ISO 8601): 7 days after the post went live. Null unless armed or waiting.
    /// </summary>
    [JsonPropertyName("until")]
    public DateTime? Until { get; set; }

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
