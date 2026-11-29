using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using OneOf;
using Peal.Core;

namespace Peal;

/// <summary>
/// The reviews of one location, the account a Google Business Profile channel posts as.
/// </summary>
[Serializable]
public record InboxReviewThread : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The location's average rating, as Google gives it for the location as a whole. Null before the first read, or when Google does not say.
    /// </summary>
    [JsonPropertyName("averageRating")]
    public OneOf<double, NonFiniteNumber>? AverageRating { get; set; }

    /// <summary>
    /// The id of the location's channel.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The thread's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// What the thread holds: always `reviews`.
    /// </summary>
    [JsonPropertyName("kind")]
    public required InboxReviewThreadKind Kind { get; set; }

    /// <summary>
    /// When Peal last read the location's reviews, in UTC (ISO 8601). Null before the first read.
    /// </summary>
    [JsonPropertyName("lastCollectedAt")]
    public DateTime? LastCollectedAt { get; set; }

    /// <summary>
    /// When the latest review Peal keeps was written or changed, in UTC (ISO 8601). Null when it keeps none.
    /// </summary>
    [JsonPropertyName("lastReviewAt")]
    public DateTime? LastReviewAt { get; set; }

    /// <summary>
    /// How many of the location's reviews Peal keeps.
    /// </summary>
    [JsonPropertyName("reviews")]
    public required int Reviews { get; set; }

    /// <summary>
    /// How many reviews the location has on Google, kept or not. Null before the first read, or when Google does not say.
    /// </summary>
    [JsonPropertyName("totalReviewCount")]
    public int? TotalReviewCount { get; set; }

    /// <summary>
    /// How many of the reviews Peal keeps wait for an answer.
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
