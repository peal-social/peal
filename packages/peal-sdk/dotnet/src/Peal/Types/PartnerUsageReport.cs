using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a partner account used across the workspaces it holds, day by day (UTC), and per workspace. Counts only: nothing here is priced or limits anything.
/// </summary>
[Serializable]
public record PartnerUsageReport : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The limits of the home workspace's plan. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("allowances")]
    public PlanAllowances? Allowances { get; set; }

    /// <summary>
    /// What the account holds now. Null on a page after the first, which answers its own workspaces alone.
    /// </summary>
    [JsonPropertyName("current")]
    public PartnerHoldings? Current { get; set; }

    /// <summary>
    /// Every day of the period, oldest first. Null on a page after the first.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<PartnerUsageReportDay>? Days { get; set; }

    /// <summary>
    /// The days the report covers.
    /// </summary>
    [JsonPropertyName("period")]
    public required UsagePeriod Period { get; set; }

    /// <summary>
    /// The home workspace's plan. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("plan")]
    public Plan? Plan { get; set; }

    /// <summary>
    /// The period's usage across every workspace that still exists, with `channelDays` from the partner's daily counts. Null on a page after the first.
    /// </summary>
    [JsonPropertyName("totals")]
    public UsageTotals? Totals { get; set; }

    /// <summary>
    /// A page of the partner's workspaces, with what each used.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public required TenantUsagePage Workspaces { get; set; }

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
