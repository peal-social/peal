using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// By role, how many would stop working if the member's role became that one: a key whose permissions the new role does not hold is revoked.
/// </summary>
[Serializable]
public record ApiKeysAtStakeRoles : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many would stop working if the member became an admin.
    /// </summary>
    [JsonPropertyName("admin")]
    public required int Admin { get; set; }

    /// <summary>
    /// How many would stop working if the member became a contributor.
    /// </summary>
    [JsonPropertyName("contributor")]
    public required int Contributor { get; set; }

    /// <summary>
    /// How many would stop working if the member became an editor.
    /// </summary>
    [JsonPropertyName("editor")]
    public required int Editor { get; set; }

    /// <summary>
    /// How many would stop working if the member became an owner.
    /// </summary>
    [JsonPropertyName("owner")]
    public required int Owner { get; set; }

    /// <summary>
    /// How many would stop working if the member became a viewer.
    /// </summary>
    [JsonPropertyName("viewer")]
    public required int Viewer { get; set; }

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
