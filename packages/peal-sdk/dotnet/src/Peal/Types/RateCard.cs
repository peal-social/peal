using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Every price, band, allowance and default of per-account pricing. Prices are cents excluding tax, billed monthly for the month past; every allowance is per billing account, across the workspaces it pays for.
/// </summary>
[Serializable]
public record RateCard : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// API requests a minute, per key and per application. With a payment method, the server's setting decides.
    /// </summary>
    [JsonPropertyName("apiRequestsPerMinute")]
    public required RateCardApiRequestsPerMinute ApiRequestsPerMinute { get; set; }

    /// <summary>
    /// How the writing assistant's prices are made: its cost, plus a margin.
    /// </summary>
    [JsonPropertyName("assistant")]
    public required RateCardAssistant Assistant { get; set; }

    /// <summary>
    /// An account-day costs this fraction of an account's monthly rate.
    /// </summary>
    [JsonPropertyName("daysPerMonth")]
    public required int DaysPerMonth { get; set; }

    /// <summary>
    /// The VAT rate, in percent, of the amount pages show beside the price: France's.
    /// </summary>
    [JsonPropertyName("displayVatRate")]
    public required int DisplayVatRate { get; set; }

    /// <summary>
    /// Each meter's allowances and ceiling.
    /// </summary>
    [JsonPropertyName("meters")]
    public required RateCardMeters Meters { get; set; }

    /// <summary>
    /// The prices, by currency: US dollars only.
    /// </summary>
    [JsonPropertyName("prices")]
    public required RateCardPrices Prices { get; set; }

    /// <summary>
    /// Media stored across the billing account, in decimal bytes (fair use).
    /// </summary>
    [JsonPropertyName("storage")]
    public required RateCardStorage Storage { get; set; }

    /// <summary>
    /// The most accounts a billing account connects until it paid an invoice.
    /// </summary>
    [JsonPropertyName("unverifiedCeiling")]
    public required int UnverifiedCeiling { get; set; }

    /// <summary>
    /// X's API, which X bills per call and Peal passes through at X's rates.
    /// </summary>
    [JsonPropertyName("x")]
    public required RateCardX X { get; set; }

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
