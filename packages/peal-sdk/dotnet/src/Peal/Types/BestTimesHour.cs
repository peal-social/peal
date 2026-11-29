using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using OneOf;
using Peal.Core;

namespace Peal;

/// <summary>
/// A weekday and hour in the reading's time zone: how many of the channel's posts went live in it, and the median of what each was given.
/// </summary>
[Serializable]
public record BestTimesHour : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The hour, from 0 to 23, in the reading's time zone.
    /// </summary>
    [JsonPropertyName("hour")]
    public required int Hour { get; set; }

    /// <summary>
    /// The median of what each of those posts was given: likes, reposts, replies and quotes together, those the platform gives. Null under 3 posts in the hour, or when the range has too few posts to rank (`enough` false).
    /// </summary>
    [JsonPropertyName("median")]
    public OneOf<double, NonFiniteNumber>? Median { get; set; }

    /// <summary>
    /// How many of the channel's posts went live in that hour.
    /// </summary>
    [JsonPropertyName("posts")]
    public required int Posts { get; set; }

    /// <summary>
    /// The weekday, in the reading's time zone.
    /// </summary>
    [JsonPropertyName("weekday")]
    public required Weekday Weekday { get; set; }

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
