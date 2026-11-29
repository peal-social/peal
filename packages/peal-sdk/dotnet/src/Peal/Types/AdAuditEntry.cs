using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A line of the ads audit trail: a decision about spending or a change to a boost, with who made it and the amounts.
/// </summary>
[Serializable]
public record AdAuditEntry : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the ad account the entry is about; null when it is about none.
    /// </summary>
    [JsonPropertyName("accountId")]
    public string? AccountId { get; set; }

    /// <summary>
    /// What happened.
    /// </summary>
    [JsonPropertyName("action")]
    public required AdAuditAction Action { get; set; }

    /// <summary>
    /// The amounts the entry records, by name (`ceiling`, `previousCeiling`, `budget`, `committed`), in the minor units of `currency`.
    /// </summary>
    [JsonPropertyName("amounts")]
    public Dictionary<string, long> Amounts { get; set; } = new Dictionary<string, long>();

    /// <summary>
    /// When it happened, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("at")]
    public required DateTime At { get; set; }

    /// <summary>
    /// The id of the boost the entry is about; null when it is about none.
    /// </summary>
    [JsonPropertyName("boostId")]
    public string? BoostId { get; set; }

    /// <summary>
    /// Who did it: a member, or an API key. Null for what Peal's own jobs found (a start confirmed, an end, a failure), and once the member's account is closed.
    /// </summary>
    [JsonPropertyName("by")]
    public AdAuditEntryBy? By { get; set; }

    /// <summary>
    /// The currency of `amounts`, an ISO 4217 code in capitals; null when the entry gives none.
    /// </summary>
    [JsonPropertyName("currency")]
    public string? Currency { get; set; }

    /// <summary>
    /// The entry's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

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
