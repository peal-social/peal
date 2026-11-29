using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A change that could break a client, which the versioning policy allows only when decided on.
/// </summary>
[Serializable]
public record BreakingChange : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What changed.
    /// </summary>
    [JsonPropertyName("change")]
    public required string Change { get; set; }

    /// <summary>
    /// Why it changed, and what clients do about it.
    /// </summary>
    [JsonPropertyName("reason")]
    public required string Reason { get; set; }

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
