using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Media stored across the billing account, in decimal bytes (fair use).
/// </summary>
[Serializable]
public record RateCardStorage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The least a billing account with a payment method may store.
    /// </summary>
    [JsonPropertyName("minimum")]
    public required long Minimum { get; set; }

    /// <summary>
    /// What each connected account adds, with a payment method.
    /// </summary>
    [JsonPropertyName("perAccount")]
    public required long PerAccount { get; set; }

    /// <summary>
    /// What a billing account without a payment method may store.
    /// </summary>
    [JsonPropertyName("withoutPaymentMethod")]
    public required long WithoutPaymentMethod { get; set; }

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
