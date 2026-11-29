using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A location's reviews whole: the reviews, the replies sent from Peal, and what its channel can do.
/// </summary>
[Serializable]
public record InboxReviewThreadDetail : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the location's channel can do about its reviews.
    /// </summary>
    [JsonPropertyName("abilities")]
    public required InboxReviewAbilities Abilities { get; set; }

    /// <summary>
    /// The channel's platform. Null once the channel was disconnected.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

    /// <summary>
    /// The replies sent from Peal, oldest first.
    /// </summary>
    [JsonPropertyName("replies")]
    public IEnumerable<InboxReviewReply> Replies { get; set; } = new List<InboxReviewReply>();

    /// <summary>
    /// The location's reviews, the latest written or changed first.
    /// </summary>
    [JsonPropertyName("reviews")]
    public IEnumerable<InboxReview> Reviews { get; set; } = new List<InboxReview>();

    /// <summary>
    /// The location's thread.
    /// </summary>
    [JsonPropertyName("thread")]
    public required InboxReviewThread Thread { get; set; }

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
