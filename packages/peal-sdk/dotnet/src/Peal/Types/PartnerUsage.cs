using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a partner account holds now, and what it held each of the last 35 days.
/// </summary>
[Serializable]
public record PartnerUsage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many channels are connected across the partner's workspaces and its home workspace, which one plan holds together.
    /// </summary>
    [JsonPropertyName("channels")]
    public required int Channels { get; set; }

    /// <summary>
    /// What the partner held at the end of each of the last 35 days.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<PartnerUsageDay> Days { get; set; } = new List<PartnerUsageDay>();

    /// <summary>
    /// How many workspaces the partner owns.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public required int Workspaces { get; set; }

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
