using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An item a feed read, and what became of it. Peal does not keep what an item says.
/// </summary>
[Serializable]
public record FeedItem : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The SHA-256 of the item's identity, in lowercase hex, which tells it apart from the feed's other items.
    /// </summary>
    [JsonPropertyName("digest")]
    public required string Digest { get; set; }

    /// <summary>
    /// The date the item gave, in UTC (ISO 8601); null when it gave none.
    /// </summary>
    [JsonPropertyName("itemAt")]
    public DateTime? ItemAt { get; set; }

    /// <summary>
    /// What became of the item.
    /// </summary>
    [JsonPropertyName("outcome")]
    public required FeedItemOutcome Outcome { get; set; }

    /// <summary>
    /// Why its picture was not attached, for a feed that attaches pictures; null otherwise.
    /// </summary>
    [JsonPropertyName("pictureSkipped")]
    public FeedPictureSkip? PictureSkipped { get; set; }

    /// <summary>
    /// The id of the draft or post made from it; null when none was made.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

    /// <summary>
    /// Why it was skipped or held back; null for the other outcomes.
    /// </summary>
    [JsonPropertyName("reason")]
    public FeedItemReason? Reason { get; set; }

    /// <summary>
    /// When Peal first read the item, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("seenAt")]
    public required DateTime SeenAt { get; set; }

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
