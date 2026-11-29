using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The trial a workspace could start once, without a payment method. No new trial is offered: the free accounts replace it.
/// </summary>
[Serializable]
public record TrialOffer : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the member asking may start it for this workspace now. Always false: no new trial is offered.
    /// </summary>
    [JsonPropertyName("available")]
    public required bool Available { get; set; }

    /// <summary>
    /// How many days the trial lasts.
    /// </summary>
    [JsonPropertyName("days")]
    public required int Days { get; set; }

    /// <summary>
    /// The plan the trial is of.
    /// </summary>
    [JsonPropertyName("plan")]
    public required PaidPlan Plan { get; set; }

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
