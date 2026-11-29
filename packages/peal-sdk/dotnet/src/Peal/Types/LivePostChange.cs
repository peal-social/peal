using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A change asked of a post that is live on one channel: `unpublish` deletes every part of it from the platform, the last part of a thread first; `edit` replaces the text of one part. It never holds an edit's text.
/// </summary>
[Serializable]
public record LivePostChange : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// True when the platform no longer had a part, as when it was deleted there before. Left out until a part was found so.
    /// </summary>
    [JsonPropertyName("alreadyGone")]
    public bool? AlreadyGone { get; set; }

    /// <summary>
    /// Why it failed: `unavailable`, `rateLimited`, `channelUnavailable`, or the platform's own code, such as `postGone` when the platform no longer has the post. Null unless its status is `failed`.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// When it ended, done or failed, in UTC (ISO 8601). Null while it is pending.
    /// </summary>
    [JsonPropertyName("finishedAt")]
    public DateTime? FinishedAt { get; set; }

    /// <summary>
    /// The change's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// What the change does.
    /// </summary>
    [JsonPropertyName("kind")]
    public required LivePostChangeKind Kind { get; set; }

    /// <summary>
    /// How many parts are still to delete, or to edit: 0 once done. An edit has 1 until it is done.
    /// </summary>
    [JsonPropertyName("partsLeft")]
    public required int PartsLeft { get; set; }

    /// <summary>
    /// The post's id.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// When the change was asked for, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("requestedAt")]
    public required DateTime RequestedAt { get; set; }

    /// <summary>
    /// Where the change stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required LivePostChangeStatus Status { get; set; }

    /// <summary>
    /// The id of the post's target on the channel it changes.
    /// </summary>
    [JsonPropertyName("targetId")]
    public required string TargetId { get; set; }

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
