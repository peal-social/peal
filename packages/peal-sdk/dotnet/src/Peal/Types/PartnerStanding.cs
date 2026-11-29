using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a workspace's people read of its partner account: the account and what it holds, if it has one, and whether they may open one themselves.
/// </summary>
[Serializable]
public record PartnerStanding : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the workspace's people may open a partner account themselves on this server.
    /// </summary>
    [JsonPropertyName("canOpen")]
    public required bool CanOpen { get; set; }

    /// <summary>
    /// The workspace's partner account. Null when it has none.
    /// </summary>
    [JsonPropertyName("partner")]
    public Partner? Partner { get; set; }

    /// <summary>
    /// What the partner account holds. Null when the workspace has none.
    /// </summary>
    [JsonPropertyName("usage")]
    public PartnerUsage? Usage { get; set; }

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
