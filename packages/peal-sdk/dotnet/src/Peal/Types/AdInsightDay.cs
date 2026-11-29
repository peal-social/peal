using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What an ad account's ads did on one day of its calendar.
/// </summary>
[Serializable]
public record AdInsightDay : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The day, on the account's calendar.
    /// </summary>
    [JsonPropertyName("day")]
    public required DateOnly Day { get; set; }

    /// <summary>
    /// What the account's ads, or its campaigns on Google Ads, did that day.
    /// </summary>
    [JsonPropertyName("totals")]
    public required PaidTotals Totals { get; set; }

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
