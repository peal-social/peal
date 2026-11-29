using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A text a recycling rule's post says in place of the source's: it replaces the first part's text and the texts by channel.
/// </summary>
[Serializable]
public record RecyclingVariant : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The post's texts by channel, in place of the source's. The media, the later parts and the options stay the source's. None when left out.
    /// </summary>
    [JsonPropertyName("overrides")]
    public IEnumerable<TextOverride>? Overrides { get; set; }

    /// <summary>
    /// The text the post says in place of the source's first part. 65536 characters at most.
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
