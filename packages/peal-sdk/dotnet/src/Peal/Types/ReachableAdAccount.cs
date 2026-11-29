using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An ad account a sign-in reaches at its network, before the workspace connects it.
/// </summary>
[Serializable]
public record ReachableAdAccount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the workspace already connects the account.
    /// </summary>
    [JsonPropertyName("connected")]
    public required bool Connected { get; set; }

    /// <summary>
    /// The account's currency, an ISO 4217 code in capitals.
    /// </summary>
    [JsonPropertyName("currency")]
    public required string Currency { get; set; }

    /// <summary>
    /// The account's id at its network, which `connectAccounts` takes in `externalIds`.
    /// </summary>
    [JsonPropertyName("externalId")]
    public required string ExternalId { get; set; }

    /// <summary>
    /// The account's name at its network.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The account's own spending cap at its network, in its currency's minor units; null when it has none.
    /// </summary>
    [JsonPropertyName("spendCap")]
    public long? SpendCap { get; set; }

    /// <summary>
    /// Where the account stands at its network.
    /// </summary>
    [JsonPropertyName("status")]
    public required AdAccountStatus Status { get; set; }

    /// <summary>
    /// The account's time zone, an IANA name such as Europe/Paris; null when the network gave one Peal does not know.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public string? TimeZone { get; set; }

    /// <summary>
    /// Why Peal cannot connect the account; null when it can.
    /// </summary>
    [JsonPropertyName("unsupported")]
    public AdAccountUnsupported? Unsupported { get; set; }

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
