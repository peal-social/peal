using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The partner account as a whole: its workspaces share one plan and one channel count.
/// </summary>
[Serializable]
public record PartnerHealthAccount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the partner's workspaces schedule and publish nothing, as they hold more channels together than the plan allows (with no customer yet, the home workspace's own standing). Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("overPlan")]
    public bool? OverPlan { get; set; }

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
