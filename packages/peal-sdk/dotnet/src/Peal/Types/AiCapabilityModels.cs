using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What the workspace uses for each use, chosen or not.
/// </summary>
[Serializable]
public record AiCapabilityModels : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Every use, chosen or not, in the order `AiCapability` lists them.
    /// </summary>
    [JsonPropertyName("models")]
    public IEnumerable<AiCapabilityModel> Models { get; set; } = new List<AiCapabilityModel>();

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
