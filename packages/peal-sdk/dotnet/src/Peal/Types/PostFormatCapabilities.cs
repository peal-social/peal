using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A kind of post whose rules differ from a feed post's on its platform, chosen by the options' `format`: its images and videos, and whether the post's text goes out with it. The text, when sent, is limited as `text` says. A format takes no parts after the first.
/// </summary>
[Serializable]
public record PostFormatCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the format is, in a sentence, in English.
    /// </summary>
    [JsonPropertyName("description")]
    public required string Description { get; set; }

    /// <summary>
    /// What a post of this format takes of images and videos.
    /// </summary>
    [JsonPropertyName("media")]
    public required MediaCapabilities Media { get; set; }

    /// <summary>
    /// The format's name, as the platform's options take it in `format`, such as `story`.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// Whether the post's text goes out with this format. A story is sent without it.
    /// </summary>
    [JsonPropertyName("sendsText")]
    public required bool SendsText { get; set; }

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
