using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What Peal reads and does on an ad account, as its network allows: a client hides what is false (the ads list, boosting and spending, reach, results).
/// </summary>
[Serializable]
public record AdAccountCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the account's ads are listed. False where the network's numbers are read by campaign (Google Ads): `listAds` answers none.
    /// </summary>
    [JsonPropertyName("ads")]
    public required bool Ads { get; set; }

    /// <summary>
    /// Whether posts may be boosted on the account and its spending turned on. False on a network Peal only reads (Google Ads), whatever the server offers.
    /// </summary>
    [JsonPropertyName("boosts")]
    public required bool Boosts { get; set; }

    /// <summary>
    /// Whether the account's numbers carry reach. Where they do not, `reach` reads 0.
    /// </summary>
    [JsonPropertyName("reach")]
    public required bool Reach { get; set; }

    /// <summary>
    /// Whether the account's numbers carry results. Where they do not, `results` is null.
    /// </summary>
    [JsonPropertyName("results")]
    public required bool Results { get; set; }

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
