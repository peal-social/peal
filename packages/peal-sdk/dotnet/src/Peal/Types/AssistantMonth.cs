using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One of the assistant's meters this calendar month (UTC), on a server that bills, for the server's models: what the billing account's month includes, what its workspaces used, the most they may use, and the price past the allowance.
/// </summary>
[Serializable]
public record AssistantMonth : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many units the billing account's month includes.
    /// </summary>
    [JsonPropertyName("allowance")]
    public required int Allowance { get; set; }

    /// <summary>
    /// The most the account may spend past the allowance a month.
    /// </summary>
    [JsonPropertyName("ceiling")]
    public required Money Ceiling { get; set; }

    /// <summary>
    /// The most units it may use this month: the allowance, and what the ceiling pays for past it.
    /// </summary>
    [JsonPropertyName("most")]
    public required int Most { get; set; }

    /// <summary>
    /// What units past the allowance cost: `cents` for every `per`, in US dollar cents excluding tax.
    /// </summary>
    [JsonPropertyName("price")]
    public required UnitPrice Price { get; set; }

    /// <summary>
    /// Whether the allowance and the price are decided. While false, clients show them as coming.
    /// </summary>
    [JsonPropertyName("priceConfirmed")]
    public required bool PriceConfirmed { get; set; }

    /// <summary>
    /// The first of next month, when the month's count starts again, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("resetsAt")]
    public required DateTime ResetsAt { get; set; }

    /// <summary>
    /// How many units the account's workspaces used this month.
    /// </summary>
    [JsonPropertyName("used")]
    public required int Used { get; set; }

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
