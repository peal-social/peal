using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A part that follows a post on a channel: a reply in its thread, or a comment under it, depending on the platform.
/// </summary>
[Serializable]
public record ReviewedPart : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many seconds the part waits after the part before it.
    /// </summary>
    [JsonPropertyName("delaySeconds")]
    public required int DelaySeconds { get; set; }

    /// <summary>
    /// The files the part shows, in order.
    /// </summary>
    [JsonPropertyName("media")]
    public IEnumerable<ReviewedMedia> Media { get; set; } = new List<ReviewedMedia>();

    /// <summary>
    /// The part's text.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
