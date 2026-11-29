using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// X's API, which X bills per call and Peal passes through at X's rates.
/// </summary>
[Serializable]
public record RateCardX : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What a billing account spends on X a month unless it changes it, in cents.
    /// </summary>
    [JsonPropertyName("defaultCeiling")]
    public required int DefaultCeiling { get; set; }

    /// <summary>
    /// X's published pay-per-use rates, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("rates")]
    public required RateCardXRates Rates { get; set; }

    /// <summary>
    /// The UTC day the rates were read on X's developer pricing page, which carries no date of its own, as `2026-11-20`.
    /// </summary>
    [JsonPropertyName("ratesReadOn")]
    public required DateOnly RatesReadOn { get; set; }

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
