using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A paid plan's prices, in cents of `Billing.currency`, excluding VAT.
/// </summary>
[Serializable]
public record PlanPrice : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The price of a month.
    /// </summary>
    [JsonPropertyName("month")]
    public required int Month { get; set; }

    /// <summary>
    /// The price of a year.
    /// </summary>
    [JsonPropertyName("year")]
    public required int Year { get; set; }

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
