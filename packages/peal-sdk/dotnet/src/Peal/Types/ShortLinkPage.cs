using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A page of the workspace's short links, with their clicks.
/// </summary>
[Serializable]
public record ShortLinkPage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The page's short links, newest first.
    /// </summary>
    [JsonPropertyName("items")]
    public IEnumerable<ShortLink> Items { get; set; } = new List<ShortLink>();

    /// <summary>
    /// Pass it as `cursor` for the next page; null on the last one.
    /// </summary>
    [JsonPropertyName("nextCursor")]
    public string? NextCursor { get; set; }

    /// <summary>
    /// The days the clicks were counted over.
    /// </summary>
    [JsonPropertyName("period")]
    public required ShortLinkPeriod Period { get; set; }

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
