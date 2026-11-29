using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Where a workspace stands against its plan. A plan that shrinks under a workspace (its trial ends, its subscription is cancelled or left unpaid) deletes nothing, so the workspace can hold more than the plan allows.
/// </summary>
[Serializable]
public record Standing : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The billing account the workspace is on, whose workspaces count their channels together, on a server that bills. Left out on one that does not, and by older servers.
    /// </summary>
    [JsonPropertyName("account")]
    public BillingAccount? Account { get; set; }

    /// <summary>
    /// Until when a workspace on the free tier that holds more accounts than it allows still schedules and publishes, in UTC (ISO 8601). It connects no more meanwhile, and must reduce or add a payment method by then; only the accounts it had connected before the grace started are graced. Null when no grace applies; older servers leave it out.
    /// </summary>
    [JsonPropertyName("graceUntil")]
    public DateTime? GraceUntil { get; set; }

    /// <summary>
    /// Whether the workspace must come back within its plan before anything else: it holds more channels or members than the plan allows, and schedules and publishes nothing until it does. Media over the plan only refuses uploads.
    /// </summary>
    [JsonPropertyName("mustReduce")]
    public required bool MustReduce { get; set; }

    /// <summary>
    /// What the workspace holds beyond its plan. Empty on a server that does not bill.
    /// </summary>
    [JsonPropertyName("over")]
    public IEnumerable<Excess> Over { get; set; } = new List<Excess>();

    /// <summary>
    /// The workspace's plan. Null on a server that does not bill.
    /// </summary>
    [JsonPropertyName("plan")]
    public Plan? Plan { get; set; }

    /// <summary>
    /// The plan that holds everything the workspace has, when it is over its own: `payAsYouGo`, with a payment method. Null within its plan, or when no plan holds that much.
    /// </summary>
    [JsonPropertyName("planWithRoom")]
    public PaidPlan? PlanWithRoom { get; set; }

    /// <summary>
    /// The posts scheduled to go out this month (UTC). While `mustReduce`, each fails when due, with `planLimit` as its reason, and can be posted again once the workspace is within its plan.
    /// </summary>
    [JsonPropertyName("scheduledPosts")]
    public required int ScheduledPosts { get; set; }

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
