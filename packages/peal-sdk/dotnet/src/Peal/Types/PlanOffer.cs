using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A plan a workspace can be on, and what it allows.
/// </summary>
[Serializable]
public record PlanOffer : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the plan allows the billing account.
    /// </summary>
    [JsonPropertyName("allowances")]
    public required PlanAllowances Allowances { get; set; }

    /// <summary>
    /// The plan.
    /// </summary>
    [JsonPropertyName("plan")]
    public required Plan Plan { get; set; }

    /// <summary>
    /// The plan's prices. Null for `free` and `payAsYouGo`, which the rate card prices.
    /// </summary>
    [JsonPropertyName("price")]
    public PlanPrice? Price { get; set; }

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
