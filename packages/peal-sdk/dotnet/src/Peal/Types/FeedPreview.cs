using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a preview read at an address: the feed's title and its newest items. Peal keeps none of it.
/// </summary>
[Serializable]
public record FeedPreview : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The feed's 3 newest items.
    /// </summary>
    [JsonPropertyName("items")]
    public IEnumerable<FeedPreviewItem> Items { get; set; } = new List<FeedPreviewItem>();

    /// <summary>
    /// What the feed calls itself; null when it gives no title.
    /// </summary>
    [JsonPropertyName("title")]
    public string? Title { get; set; }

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
