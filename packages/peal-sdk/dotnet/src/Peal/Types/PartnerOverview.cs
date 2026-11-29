using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A partner account, with what it holds.
/// </summary>
[Serializable]
public record PartnerOverview : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The partner account.
    /// </summary>
    [JsonPropertyName("partner")]
    public required Partner Partner { get; set; }

    /// <summary>
    /// What the partner account holds.
    /// </summary>
    [JsonPropertyName("usage")]
    public required PartnerUsage Usage { get; set; }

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
