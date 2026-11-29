using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The subscription that buys the workspace its plan.
/// </summary>
[Serializable]
public record BillingSubscription : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the subscription ends when the period paid for does.
    /// </summary>
    [JsonPropertyName("cancelAtPeriodEnd")]
    public required bool CancelAtPeriodEnd { get; set; }

    /// <summary>
    /// When the period paid for ends, in UTC (ISO 8601): the next payment, or the end.
    /// </summary>
    [JsonPropertyName("currentPeriodEnd")]
    public DateTime? CurrentPeriodEnd { get; set; }

    /// <summary>
    /// When the subscription ends once it is set to end, in UTC (ISO 8601): with the period paid for, or on the later day its cancellation asked for. Null while it renews.
    /// </summary>
    [JsonPropertyName("endsAt")]
    public DateTime? EndsAt { get; set; }

    /// <summary>
    /// How often it is paid for.
    /// </summary>
    [JsonPropertyName("interval")]
    public required BillingInterval Interval { get; set; }

    /// <summary>
    /// The plan it buys.
    /// </summary>
    [JsonPropertyName("plan")]
    public required PaidPlan Plan { get; set; }

    /// <summary>
    /// When the contract started, in UTC (ISO 8601): the trial's first day for a trial.
    /// </summary>
    [JsonPropertyName("startedAt")]
    public DateTime? StartedAt { get; set; }

    /// <summary>
    /// Where it stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required SubscriptionStatus Status { get; set; }

    /// <summary>
    /// When its trial ends, in UTC (ISO 8601), for a subscription that started with one. Null otherwise.
    /// </summary>
    [JsonPropertyName("trialEnd")]
    public DateTime? TrialEnd { get; set; }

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
