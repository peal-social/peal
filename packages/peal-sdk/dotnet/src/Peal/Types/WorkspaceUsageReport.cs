using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a workspace used against its plan, now and day by day (UTC). Counts only: nothing here is priced or limits anything.
/// </summary>
[Serializable]
public record WorkspaceUsageReport : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The plan's limits. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("allowances")]
    public PlanAllowances? Allowances { get; set; }

    /// <summary>
    /// What each limit counts now, as the billing page shows it.
    /// </summary>
    [JsonPropertyName("current")]
    public required Usage Current { get; set; }

    /// <summary>
    /// Every day of the period, oldest first.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<UsageDay> Days { get; set; } = new List<UsageDay>();

    /// <summary>
    /// The days the report covers.
    /// </summary>
    [JsonPropertyName("period")]
    public required UsagePeriod Period { get; set; }

    /// <summary>
    /// The workspace's plan. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("plan")]
    public Plan? Plan { get; set; }

    /// <summary>
    /// For a workspace a partner owns, whose channels count against the plan of the partner's home workspace. Null otherwise.
    /// </summary>
    [JsonPropertyName("sharedWith")]
    public UsageSharing? SharedWith { get; set; }

    /// <summary>
    /// The period's usage, added up.
    /// </summary>
    [JsonPropertyName("totals")]
    public required UsageTotals Totals { get; set; }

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
