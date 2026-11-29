using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What is priced in one currency: the account ladder and each meter.
/// </summary>
[Serializable]
public record Prices : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The graduated ladder of connected accounts, from a billing account's first.
    /// </summary>
    [JsonPropertyName("accounts")]
    public required PricesAccounts Accounts { get; set; }

    /// <summary>
    /// The price of each unit past a meter's allowance.
    /// </summary>
    [JsonPropertyName("meters")]
    public required PricesMeters Meters { get; set; }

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
