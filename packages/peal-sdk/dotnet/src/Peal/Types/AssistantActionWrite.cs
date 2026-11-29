using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AssistantActionWrite : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The language to write in. Left out, the subject's own language.
    /// </summary>
    [JsonPropertyName("language")]
    public TranslationLanguage? Language { get; set; }

    /// <summary>
    /// Whether the post shows images or videos: the text is then held to the platform's limit for a caption, where it sets one (Telegram: 1,024 characters rather than 4,096). False when left out.
    /// </summary>
    [JsonPropertyName("media")]
    public bool? Media { get; set; }

    /// <summary>
    /// The platform whose limits the post must fit. Left out, none.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

    /// <summary>
    /// The tone to write in, when one is wanted.
    /// </summary>
    [JsonPropertyName("tone")]
    public AssistantTone? Tone { get; set; }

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
