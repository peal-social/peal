using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AdSpendingDecision
{
    /// <summary>
    /// The ad account's id in Peal, as `listAccounts` answers it.
    /// </summary>
    [JsonIgnore]
    public required string AccountId { get; set; }

    /// <summary>
    /// Whether the account may spend through Peal.
    /// </summary>
    [JsonPropertyName("enabled")]
    public required bool Enabled { get; set; }

    /// <summary>
    /// The most the account's boosts may commit in one calendar month of its time zone: `amount` in minor units, and `currency`, which must be the account's. Required to turn spending on.
    /// </summary>
    [JsonPropertyName("monthlyCeiling")]
    public AdMoney? MonthlyCeiling { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
