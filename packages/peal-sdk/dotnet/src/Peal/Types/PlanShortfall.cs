using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The limit of the workspace's plan a post would pass, as PlanLimitReached tells it.
/// </summary>
[Serializable]
public record PlanShortfall : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many of `limit` the plan allows, across every workspace of its billing account.
    /// </summary>
    [JsonPropertyName("allowed")]
    public required long Allowed { get; set; }

    /// <summary>
    /// The workspace's billing page in the web app, where an owner or an admin orders a plan.
    /// </summary>
    [JsonPropertyName("billingUrl")]
    public required string BillingUrl { get; set; }

    /// <summary>
    /// The limit the post would pass.
    /// </summary>
    [JsonPropertyName("limit")]
    public required PlanLimit Limit { get; set; }

    /// <summary>
    /// The workspace's plan.
    /// </summary>
    [JsonPropertyName("plan")]
    public required Plan Plan { get; set; }

    /// <summary>
    /// The plan with room for the post: `payAsYouGo` when a payment method gives room. Null when no plan holds that much.
    /// </summary>
    [JsonPropertyName("planWithRoom")]
    public PaidPlan? PlanWithRoom { get; set; }

    /// <summary>
    /// How many the workspace holds now, counted as the limit counts them.
    /// </summary>
    [JsonPropertyName("used")]
    public required long Used { get; set; }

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
