using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record RecyclingVariantsInvalidEncodedVariantsItem : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The variant's place in the list, from 1.
    /// </summary>
    [JsonPropertyName("variant")]
    public required int Variant { get; set; }

    /// <summary>
    /// Every rule the post breaks with this variant, as scheduling it would answer them.
    /// </summary>
    [JsonPropertyName("violations")]
    public IEnumerable<ContentViolation> Violations { get; set; } = new List<ContentViolation>();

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
