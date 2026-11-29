using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Snapchat Public Profile, as a Spotlight whose description is the post's text. Scheduling needs none of them; `locale` is the Spotlight's language and country, as Snap's `locale` takes them (`en_US`), and `en_US` when left out.
/// </summary>
[Serializable]
public record SnapchatOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The Spotlight's language and country, as Snap's `locale` takes them: `en_US`. `en_US` when left out.
    /// </summary>
    [JsonPropertyName("locale")]
    public string? Locale { get; set; }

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
