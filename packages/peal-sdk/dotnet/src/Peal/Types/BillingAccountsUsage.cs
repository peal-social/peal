using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The connected accounts of a workspace's billing account this calendar month (UTC), which per-account pricing bills: each day counts the most accounts connected at once across the account's workspaces, for days 1 to 30 (the 31st is free), and the month's account-days go through the rate card's ladder.
/// </summary>
[Serializable]
public record BillingAccountsUsage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The month's account-days so far, today's included. Null on a server that does not bill, which counts none.
    /// </summary>
    [JsonPropertyName("accountDays")]
    public long? AccountDays { get; set; }

    /// <summary>
    /// The accounts this workspace connected itself.
    /// </summary>
    [JsonPropertyName("connected")]
    public required int Connected { get; set; }

    /// <summary>
    /// What the month's account-days cost so far, by the rate card's ladder, in US dollar cents excluding tax. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("estimate")]
    public Money? Estimate { get; set; }

    /// <summary>
    /// What one more account would cost a month, at the band it falls in, in US dollar cents excluding tax. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("nextAccount")]
    public Money? NextAccount { get; set; }

    /// <summary>
    /// The accounts connected across the billing account's workspaces.
    /// </summary>
    [JsonPropertyName("pooled")]
    public required int Pooled { get; set; }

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
