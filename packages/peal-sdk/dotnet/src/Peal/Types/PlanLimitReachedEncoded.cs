using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The workspace's plan (`plan`) allows `allowed` of `limit`, across every workspace of its billing account, and holds `used`: nothing was changed. `planWithRoom` is `payAsYouGo` when a payment method gives room (as for a third connected account on the free tier), which an owner or an admin adds by ordering on the billing page (`billingUrl`); it is null when no plan holds that much. Removing some makes room too. A workspace holding more than its plan allows, as after a subscription ended, adds nothing until it is back within it.
/// </summary>
[Serializable]
public record PlanLimitReachedEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `PlanLimitReached`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required PlanLimitReachedEncodedTag Tag { get; set; }

    /// <summary>
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    /// </summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }

    /// <summary>
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    /// </summary>
    [JsonPropertyName("requestId")]
    public string? RequestId { get; set; }

    /// <summary>
    /// How many of `limit` the plan allows; a count of bytes for `mediaStorage`.
    /// </summary>
    [JsonPropertyName("allowed")]
    public required long Allowed { get; set; }

    /// <summary>
    /// The workspace's billing page in the web app, where an owner or an admin orders a plan.
    /// </summary>
    [JsonPropertyName("billingUrl")]
    public required string BillingUrl { get; set; }

    /// <summary>
    /// What the plan allows no more of.
    /// </summary>
    [JsonPropertyName("limit")]
    public required PlanLimit Limit { get; set; }

    /// <summary>
    /// The plan the workspace is on.
    /// </summary>
    [JsonPropertyName("plan")]
    public required Plan Plan { get; set; }

    /// <summary>
    /// The plan with room for what was refused: `payAsYouGo` when a payment method gives room; null when no plan holds that much.
    /// </summary>
    [JsonPropertyName("planWithRoom")]
    public PaidPlan? PlanWithRoom { get; set; }

    /// <summary>
    /// How many the workspace holds now, counted as the limit counts them: more than `allowed` after a move to a smaller plan.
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
