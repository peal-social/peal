using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What this server offers of ads, and on which networks.
/// </summary>
[Serializable]
public record AdsStatus : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the server offers of ads.
    /// </summary>
    [JsonPropertyName("mode")]
    public required AdsMode Mode { get; set; }

    /// <summary>
    /// The ad networks the server reaches.
    /// </summary>
    [JsonPropertyName("networks")]
    public IEnumerable<AdNetwork> Networks { get; set; } = new List<AdNetwork>();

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
