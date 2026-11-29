using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How many of the API keys a member made would stop working if they were removed or given another role. Keys made before Peal recorded their maker are not counted, as they stay.
/// </summary>
[Serializable]
public record ApiKeysAtStake : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many would stop working if the member were removed.
    /// </summary>
    [JsonPropertyName("removal")]
    public required int Removal { get; set; }

    /// <summary>
    /// By role, how many would stop working if the member's role became that one: a key whose permissions the new role does not hold is revoked.
    /// </summary>
    [JsonPropertyName("roles")]
    public required ApiKeysAtStakeRoles Roles { get; set; }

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
