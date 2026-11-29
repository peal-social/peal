using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Who a boost is shown to: people in some countries (ISO 3166-1 alpha-2 codes in capitals, 25 at most), between two ages (18 to 65, 65 meaning "65 and over"). Nothing finer.
/// </summary>
[Serializable]
public record BoostAudience : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The oldest age the boost is shown to, from 18 to 65; 65 means "65 and over".
    /// </summary>
    [JsonPropertyName("ageMax")]
    public required int AgeMax { get; set; }

    /// <summary>
    /// The youngest age the boost is shown to, from 18 to 65.
    /// </summary>
    [JsonPropertyName("ageMin")]
    public required int AgeMin { get; set; }

    /// <summary>
    /// The countries the boost is shown in, as ISO 3166-1 alpha-2 codes in capitals (`FR`): 1 to 25, each once.
    /// </summary>
    [JsonPropertyName("countries")]
    public IEnumerable<string> Countries { get; set; } = new List<string>();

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
