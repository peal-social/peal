using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a part of a post after its first would be on a channel, counted as the platform counts it.
/// </summary>
[Serializable]
public record PartPreview : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many hashtags it holds.
    /// </summary>
    [JsonPropertyName("hashtags")]
    public required LimitedCount Hashtags { get; set; }

    /// <summary>
    /// How many different links it holds.
    /// </summary>
    [JsonPropertyName("links")]
    public required LimitedCount Links { get; set; }

    /// <summary>
    /// How many images and videos the channel receives with it.
    /// </summary>
    [JsonPropertyName("media")]
    public required LimitedCount Media { get; set; }

    /// <summary>
    /// How many mentions it holds.
    /// </summary>
    [JsonPropertyName("mentions")]
    public required LimitedCount Mentions { get; set; }

    /// <summary>
    /// The part's place, from 1: the place a violation of this part names.
    /// </summary>
    [JsonPropertyName("part")]
    public required int Part { get; set; }

    /// <summary>
    /// The text the channel receives for the part.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <summary>
    /// Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.
    /// </summary>
    [JsonPropertyName("textCounts")]
    public IEnumerable<TextCount> TextCounts { get; set; } = new List<TextCount>();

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
