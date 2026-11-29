using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A lookup a channel has: its name, the fields its input takes, whether its answer comes in pages, and the options of the platform whose values it answers.
/// </summary>
[Serializable]
public record LookupDescription : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The names of the platform's options whose values the lookup answers.
    /// </summary>
    [JsonPropertyName("fills")]
    public IEnumerable<string> Fills { get; set; } = new List<string>();

    /// <summary>
    /// The fields the lookup's input takes, each saying whether the lookup needs it.
    /// </summary>
    [JsonPropertyName("input")]
    public IEnumerable<FieldDescription> Input { get; set; } = new List<FieldDescription>();

    /// <summary>
    /// The lookup's name, which `channels.lookups.run` takes.
    /// </summary>
    [JsonPropertyName("name")]
    public required LookupName Name { get; set; }

    /// <summary>
    /// Whether the answer comes in pages: each names the next page's `cursor` until the last one.
    /// </summary>
    [JsonPropertyName("paged")]
    public required bool Paged { get; set; }

    /// <summary>
    /// The platform the lookup asks.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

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
